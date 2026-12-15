'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const activity = require('../utils/notificationEvent');
const filename = require.resolve('../models/ActivityLog');
require.cache[filename] = {id:filename, filename, loaded:true, exports:{create:async()=>{}}};
const audit = require('../middleware/activityAudit');
const hooks = {}, delivered = [];
audit.install({addHook:(name,fn)=>hooks[name]=fn},{activity,deliver:async msg=>delivered.push(msg)});

const actor = {name:'Ada',roleName:'hotelmanager'};
const change = (resource,action='create',extra={})=>({resource,action,fields:[],...extra});
const event = (...receptionChanges)=>activity({user:actor,receptionChanges});
function instance(name,data,previous={}) {
  return {constructor:{name,primaryKeyAttribute:'id'},get:key=>typeof key==='object'?data:data[key],
    changed:()=>Object.keys(data),previous:key=>previous[key]};
}
async function request(write,user=actor,path='/portal/action') {
  const res=new EventEmitter();
  res.statusCode=200;
  const before=delivered.length;
  await new Promise((resolve,reject)=>{
    audit.middleware({user,originalUrl:path,method:'POST'},res,()=>{
      write().then(()=>{res.emit('finish');setImmediate(resolve);},reject);
    });
  });
  return delivered.slice(before);
}

test('only selected staff actions notify, with one alert per operation',()=>{
  for (const [model,title] of [['expense','Expense'],['damage','Damages'],['pricingconfig','Price settings']]) {
    for (const action of ['create','update','delete']) assert.equal(event(change(model,action)).title,title);
  }
  assert.equal(event(change('booking_revision'),change('hotelbooking','update')).title,'Booking edited');
  assert.equal(event(change('paymenthistory'),change('stay_extension')).title,'Stay extended');
  assert.equal(event(change('roomtransfer'),change('hotelbooking','update')).title,'Room transfer');
  assert.equal(activity({auditPath:'/portal/exchange-rooms',user:actor,
    receptionChanges:[change('roomtransfer'),change('roomtransfer')]}).title,'Room exchange');
  assert.equal(event(change('roomcategory','update')).title,'Room category');
  assert.equal(event(change('roomnumber','update',{fields:['room_number']})).title,'Room edited');
  assert.equal(event(change('images','create',{imageType:'hotelroom'})).title,'Room photos');
  assert.equal(event(change('hotel_setting','update',{fields:['caution_fee_default']})).title,'Caution fee settings');
  for(const [feeStatus,verb] of [['paid','collected'],['hold','held'],['refunded','refunded']]) {
    assert.equal(event(change('hotelbooking','update',{fields:['caution_fee_status'],feeStatus})).body,'Ada '+verb+' a caution fee.');
  }
});
test('page visits, failures, ordinary payments, status repairs and unrelated changes stay silent',()=>{
  for(const method of ['GET','POST','PATCH','DELETE']) {
    const req={method,user:actor,headers:{'sec-fetch-mode':'navigate'}};
    assert.equal(activity(req),undefined);
    assert.equal(activity({...req,receptionChanges:[change('expense')]},true),undefined);
  }
  assert.equal(event(change('user'),change('partpayment'),change('paymenthistory'),change('images','delete',{imageType:'gym'}),
    change('hotelbooking','update',{fields:['status','amount_paid','balance','checked_in']}),
    change('roomnumber','update',{fields:['status','updatedAt']})),undefined);
});
test('only confirmed online bookings notify, ignoring duplicate webhook status writes',async()=>{
  const confirm=async status=>request(async()=>{
    const options={model:{name:'hotelbooking',rawAttributes:{booked_from:{},status:{},id:{}},
      findAll:async()=>[{id:1,booked_from:'web-online',status}]},attributes:{status:'success'}};
    await hooks.beforeBulkUpdate(options);
    await hooks.afterBulkUpdate(options);
  },null,'/payments/paystack/webhook');
  assert.equal((await confirm('initiated'))[0].title,'Online booking');
  assert.equal((await confirm('success')).length,0);
  assert.equal(event(change('hotelbooking','create',{status:'initiated',source:'web-online'})),undefined);
  assert.equal(event(change('hotelbooking','create',{status:'part-payment',source:'reception'})).title,'New booking');
});
test('bar orders notify once and only positive stock additions count',async()=>{
  const bar={name:'Bar staff',roleName:'bar manager'};
  const stock=(before,after)=>hooks.afterUpdate(instance('Drink',{totalStock:after},{totalStock:before}),{});
  assert.equal((await request(()=>stock(2,5),bar))[0].title,'Bar stock');
  assert.equal((await request(()=>stock(5,2),bar)).length,0);
  assert.equal((await request(()=>stock(5,5),bar)).length,0);
  assert.equal((await request(()=>hooks.afterCreate(instance('Drink',{totalStock:5}),{}),bar))[0].title,'Bar stock');
  const sale=await request(async()=>{
    await stock(5,5);
    for(let i=0;i<2;i++) await hooks.afterCreate(instance('DrinkLog',{quantity:1}),{});
  },bar);
  assert.deepEqual(sale.map(m=>m.title),['Bar sale']);
});
test('automatic handovers notify separately after commit, excluding guest information',async()=>{
  const before=delivered.length, commits=[];
  for(const automaticStay of ['checkout','check-in']) {
    await hooks.afterUpdate(instance('hotelbooking',{room_number:'04',guest_name:'Private'}),
      {automaticStay,transaction:{afterCommit:fn=>commits.push(fn)}});
  }
  assert.equal(delivered.length,before);
  commits.forEach(fn=>fn());
  await new Promise(resolve=>setImmediate(resolve));
  const alerts=delivered.slice(before);
  assert.deepEqual(alerts.map(m=>m.title),['Automatic checkout','Automatic check-in']);
  assert.ok(alerts.every(m=>m.body.includes('04')&&!m.body.includes('Private')));
});
