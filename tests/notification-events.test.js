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

const stay={id:7,room_number:'09',room_name:'Istanbul',guest_name:'Private',amount:34000000,night:2,
  start:new Date('2026-12-14T23:00:00Z'),end:new Date('2026-12-17T11:00:00Z'),status:'success'};
async function bulk(resource,row,attributes) {
  const options={model:{name:resource,rawAttributes:row,findAll:async()=>[row]},attributes};
  await hooks.beforeBulkUpdate(options);
  await hooks.afterBulkUpdate(options);
}
test('new and online bookings include room, naira total, nights and Lagos dates without guest data',async()=>{
  const [created]=await request(()=>hooks.afterCreate(instance('hotelbooking',stay),{}));
  const [online]=await request(()=>bulk('hotelbooking',{...stay,status:'pending',booked_from:'web-online'},
    {status:'success'}),null,'/payments/paystack/webhook');
  for (const alert of [created,online]) {
    assert.match(alert.body,/Room 09 · Istanbul · Total ₦340,000 · 2 nights · 15 Dec 2026 – 17 Dec 2026/);
    assert.doesNotMatch(alert.body,/Private/);
  }
});
test('extension, fee and check-in change preserve the right dates and separate charges',async()=>{
  const [extended]=await request(async()=>{
    await hooks.afterCreate(instance('stay_extension',{added_nights:1,additional_amount:17000000}),{});
    await bulk('hotelbooking',stay,{end:new Date('2026-12-18'),amount:51000000,night:3});
  });
  assert.match(extended.body,/\+1 night · ₦170,000/);
  assert.match(extended.body,/Total ₦510,000 · 3 nights · 15 Dec 2026 – 18 Dec 2026/);
  const [held]=await request(()=>bulk('hotelbooking',{...stay,caution_fee_amount:5000000},{caution_fee_status:'hold'}));
  assert.match(held.body,/held a caution fee.*Caution fee ₦50,000.*Room 09.*₦340,000/s);
  const [moved]=await request(async()=>{
    await hooks.afterUpdate(instance('hotelbooking',{...stay,start:new Date('2026-12-21'),end:new Date('2026-12-23')}),{postponedFrom:stay});
    await hooks.afterCreate(instance('booking_revision',{}),{});
  });
  assert.equal(moved.title,'Check-in changed');
  assert.match(moved.body,/Previous dates 15 Dec 2026 – 17 Dec 2026.*21 Dec 2026 – 23 Dec 2026/s);
});
test('retention, release and damage use room records without inventing a booking',async()=>{
  const room={room_number:'04',room_name:'Abuja'};
  const retained={is_retained:true,retained_from:new Date('2026-12-15'),retained_to:new Date('2026-12-17')};
  const [hold]=await request(()=>bulk('roomnumber',room,retained));
  const [release]=await request(()=>bulk('roomnumber',{...room,...retained},{is_retained:false,retained_from:null,retained_to:null}));
  assert.deepEqual([hold.title,release.title],['Room retained','Room released']);
  for (const alert of [hold,release]) assert.match(alert.body,/Room 04 · Abuja · 2 nights · 15 Dec 2026 – 17 Dec 2026/);
  const [damage]=await request(()=>hooks.afterCreate(instance('damage',{...room,action_type:'repair',amount:450000,damage_date:new Date('2026-12-15')}),{}));
  assert.match(damage.body,/Room 04 · Abuja · repair · ₦4,500 · 15 Dec 2026/);
});
test('handover and room transfer include the stay, with no guest data on device',async()=>{
  const [automatic]=await request(()=>hooks.afterUpdate(instance('hotelbooking',stay),{automaticStay:'checkout'}));
  assert.match(automatic.body,/Room 09 · Istanbul · Total ₦340,000 · 2 nights · 15 Dec 2026 – 17 Dec 2026/);
  const [transfer]=await request(async()=>{
    await bulk('hotelbooking',stay,{room_number:'07',room_name:'Bari'});
    await hooks.afterCreate(instance('roomtransfer',{old_room_number:'09',new_room_number:'07'}),{});
  });
  assert.match(transfer.body,/Room 09 → Room 07.*Bari.*₦340,000/s);
  assert.doesNotMatch(transfer.body,/Private/);
});
test('bar and pricing use naira while expenses and fee settings use kobo',async()=>{
  const create=(name,data)=>hooks.afterCreate(instance(name,data),{});
  const [sale]=await request(async()=>{
    await create('DrinkLog',{quantity:2,amount:3500});
    await create('DrinkLog',{quantity:1,amount:1200});
  });
  assert.match(sale.body,/3 sold · ₦4,700/);
  const [price]=await request(()=>create('pricingconfig',{special_price:'170000.00',category_name:'Deluxe',
    start_date:new Date('2026-12-15'),end_date:new Date('2027-01-01')}));
  assert.match(price.body,/Deluxe · ₦170,000\/night · 15 Dec 2026 – 1 Jan 2027/);
  assert.match((await request(()=>create('expense',{amount:800000})))[0].body,/₦8,000/);
  assert.match((await request(()=>create('hotel_setting',{caution_fee_default:3000000})))[0].body,/₦30,000/);
});
