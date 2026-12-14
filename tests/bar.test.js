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
  create:async(data,options)=>{assert.equal(options.transaction,tx);logs.push(data);},
  findAll:async({where})=>logs.filter(row=>row.createdAt>=where.createdAt[Op.gte]&&row.createdAt<where.createdAt[Op.lt])
});
stub('../middleware/checkAuthCookie',(req,res,next)=>{
  req.user={name:'Ada',roleName:role,email:'a@example.org'};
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
