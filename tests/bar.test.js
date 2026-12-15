'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {Op} = require('sequelize');
const ejs = require('ejs');
const barDay = require('../utils/barDay');
function stub(path,exports) {
  const filename=require.resolve(path);
  require.cache[filename]={filename,loaded:true,exports};
}
let drinks,logs,role;
const tx={LOCK:{UPDATE:'UPDATE'}};
stub('../config/connectDB',{transaction:fn=>fn(tx)});
stub('../models/Drinks',{
  findByPk:async(id,options)=>{
    assert.equal(options.transaction,tx);
    assert.equal(options.lock,'UPDATE');
    return drinks.find(d=>d.id===id);
  },
  findAll:async()=>drinks,
  create:async data=>drinks.push(data)
});
stub('../models/DrinksLog',{
  create:async(data,options)=>{assert.equal(options.transaction,tx);logs.push({...data,id:logs.length+1,update(values,opts){
    assert.equal(opts.transaction,tx);
    Object.assign(this,values);
  }});},
  findByPk:async(id,options)=>{
    assert.equal(options.transaction,tx);
    assert.equal(options.lock,'UPDATE');
    return logs.find(row=>row.id===id);
  },
  findAll:async({where})=>logs.filter(row=>(where.voidedAt!==null||!row.voidedAt)&&row.createdAt>=where.createdAt[Op.gte]&&row.createdAt<where.createdAt[Op.lt])
});
stub('../middleware/checkAuthCookie',(req,res,next)=>{
  req.user={_id:'staff1',name:'Ada',roleName:role,email:'a@example.org'};
  next();
});
process.env.JWT_SECRET='test';
const bar=require('../services/bar');
const router=require('../routes/Bar');
function visit(path,body,query={}) {
  return new Promise((resolve,reject)=>{
    const req={path,url:path,method:body?'POST':'GET',cookies:{jwtToken:'abc'},body,query};
    const res={set(){},status(code){this.code=code;return this;},json(data){resolve({...data,code:this.code});},
      render(file,data){resolve({file,data});},send(message){resolve({message,code:this.code});}};
    router.handle(req,res,error=>reject(error||Error('route missing')));
  });
}
test.beforeEach(()=>{
  role='bar manager';
  logs=[];
  drinks=[{id:1,name:'Water',price:450.5,totalStock:10,totalSales:2,leftInStock:9,
    updatedAt:new Date('2026-01-01'),update(data,options){
      assert.equal(options.transaction,tx);
      Object.assign(this,data,{updatedAt:new Date(+this.updatedAt+1000)});
    }}];
});
const order=quantity=>({day:barDay().day,cart:[{id:1,quantity,total:1,version:drinks[0].updatedAt.toISOString()}]});
test('successive orders use locked stock, server pricing and authenticated staff',async()=>{
  const stale=order(2);
  await bar.sell(order(3),{name:'Ada'});
  await assert.rejects(bar.sell(stale,{}),/changed/);
  await bar.sell(order(2),{name:'Ada'});
  assert.equal(drinks[0].leftInStock,3);
  assert.deepEqual(logs.map(l=>l.amount),[1351.5,901]);
  assert.equal(logs[0].staff_name,'Ada');
  await assert.rejects(bar.sell(order(4),{}),/Insufficient/);
  assert.equal(logs.length,2);
});
test('invalid quantities, duplicate lines and missing drinks cannot partially sell',async()=>{
  for(const n of [0,-1,1.5,'two']) await assert.rejects(bar.sell(order(n),{}));
  const input=order(2);
  input.cart.push({...input.cart[0]});
  await assert.rejects(bar.sell(input,{}),/Duplicate/);
  input.cart[1].id=4;
  await assert.rejects(bar.sell(input,{}),/changed/);
  assert.equal(logs.length,0);
  assert.equal(drinks[0].totalSales,2);
});
test('midnight Lagos resets totals while retaining stock and historical sales',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-14T22:59:59Z')});
  const input=order(2);
  await bar.sell(input,{name:'Ada'});
  const prior=order(1);
  assert.equal((await visit('/bar')).data.units,2);
  t.mock.timers.tick(1000);
  assert.equal(barDay().day,'2026-12-15');
  await assert.rejects(bar.sell(prior,{}),/new bar day/);
  const today=(await visit('/bar')).data;
  assert.equal(today.revenue,0);
  assert.equal(today.units,0);
  assert.equal(bar.remaining(today.drinks[0]),6);
  const past=(await visit('/bar-records',null,{start:'2026-12-14'})).data;
  assert.equal(past.revenue,901);
  assert.equal(past.units,2);
  assert.throws(()=>barDay('2026-02-30'));
});
test('stock count preserves sales counters and rejects stale edits',async()=>{
  const input={id:1,version:drinks[0].updatedAt.toISOString(),price:'450',totalStock:'22',name:'Water'};
  await bar.inventory(input,true);
  assert.equal(bar.remaining(drinks[0]),22);
  assert.equal(drinks[0].totalSales,2);
  await assert.rejects(bar.inventory(input,true),/changed/);
  await bar.inventory({...input,name:'Juice'},false);
  assert.equal(drinks[1].leftInStock,22);
});
test('bar pages render, limit access and protect writes',async()=>{
  for(role of ['ceo','hotelmanager','bar manager']){
    for(const path of ['/bar','/bar-records','/bar-all-drinks']){
      if(role==='bar manager'&&path==='/bar-all-drinks'){
        assert.equal((await visit(path)).code,403);
        continue;
      }
      const {file,data}=await visit(path);
      assert.match(await ejs.renderFile(file,data),/Bar service/);
    }
  }
  assert.equal((await visit('/bar-buy',order(1))).code,403);
  const {csrf}=(await visit('/bar')).data;
  assert.equal((await visit('/bar-buy',{...order(1),csrf})).code,201);
  role='Cleaners';
  assert.equal((await visit('/bar')).code,403);
  assert.equal((await visit('/bar-buy',{...order(1),csrf})).code,403);
});
test('bar staff cannot create or edit inventory even with a valid token',async()=>{
  const {file,data}=await visit('/bar');
  assert.doesNotMatch(await ejs.renderFile(file,data),/bar-create-drinks|bar-all-drinks|Save stock/);
  const body={csrf:data.csrf,name:'juice',price:250,totalStock:10};
  assert.equal((await visit('/bar-create-drinks')).code,403);
  for(const path of ['/bar-create-drinks','/bar-edit-drinks']){
    assert.equal((await visit(path,body)).code,403);
  }
  assert.equal(drinks.length,1);
  for(role of ['hotelmanager','ceo']){
    assert.equal((await visit('/bar-create-drinks',{...body,name:role})).code,201);
    assert.equal((await visit('/bar-edit-drinks',{...body,id:1,version:drinks[0].updatedAt.toISOString()})).code,201);
  }
});
test('only the seller or management can reverse a recent line, restoring stock once',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-15T10:00:00Z')});
  const {csrf}=(await visit('/bar')).data;
  await visit('/bar-buy',{...order(3),csrf,sellerId:'forged'});
  await visit('/bar-buy',{...order(1),csrf});
  assert.equal(logs[0].sellerId,'staff1');
  const recent=await visit('/bar-records');
  assert.match(await ejs.renderFile(recent.file,recent.data),/Remove sale/);
  await assert.rejects(bar.removeSale(1,{_id:'other',roleName:'bar manager'}),/unavailable/);
  assert.equal((await visit('/bar-remove-sale',{id:1})).code,403);
  t.mock.timers.tick(3*3600000-1);
  assert.equal((await visit('/bar-remove-sale',{id:1,csrf})).status,true);
  assert.equal(logs[0].voidedBy,'staff1');
  assert.equal(drinks[0].leftInStock,7);
  assert.equal(drinks[0].totalSales,3);
  assert.equal((await visit('/bar')).data.revenue,450.5);
  assert.equal((await visit('/bar-remove-sale',{id:1,csrf})).status,false);
  assert.equal(drinks[0].leftInStock,7);
  t.mock.timers.tick(1);
  for(role of ['bar manager','hotelmanager','ceo']){
    assert.equal((await visit('/bar-remove-sale',{id:2,csrf,createdAt:new Date()})).status,false);
  }
  assert.equal(drinks[0].leftInStock,7);
  const locked=await visit('/bar');
  assert.doesNotMatch(await ejs.renderFile(locked.file,locked.data),/data-sale=/);
});
test('recent sales can be reversed across midnight and after a drink rename',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-14T22:59:59Z')});
  await bar.sell(order(2),{_id:'staff1',name:'Ada'});
  t.mock.timers.tick(60000);
  drinks[0].name='Sparkling water';
  await bar.removeSale(1,{_id:'boss',roleName:'hotelmanager'});
  assert.equal(logs[0].voidedBy,'boss');
  assert.equal(drinks[0].leftInStock,8);
  assert.equal((await visit('/bar-records',null,{start:'2026-12-14'})).data.units,0);
});
