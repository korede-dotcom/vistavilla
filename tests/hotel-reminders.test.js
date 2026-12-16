'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {plan,run}=require('../services/hotelReminders');
const at=(hour,date='2026-12-27')=>new Date(date+'T'+String(hour).padStart(2,'0')+':00:00+01:00');
const rooms=[1,2].map(id=>({_id:id,room_number:String(id)}));
const booking={id:1,room_number:'1',room_id:1,status:'success',start:at(12,'2026-12-26'),end:at(12),createdAt:at(9,'2026-12-26')};
const arrival={...booking,id:2,start:at(12),end:at(12,'2026-12-28')};
const keys=alerts=>alerts.map(a=>a.eventId.split(':').pop());

test('quiet mornings follow Lagos time, confirmed sales and available inventory',()=>{
  for(const hour of [9,10,11,12,13]){
    const messages=plan(at(hour),rooms,[booking]);
    assert.equal(keys(messages).includes('quiet-'+hour),hour>=10 && hour<=12);
  }
  for(const status of ['cancelled','pending','success']){
    const messages=plan(at(10),rooms,[{...arrival,status,createdAt:at(9)}]);
    assert.equal(keys(messages).includes('quiet-10'),status!=='success');
  }
  assert.deepEqual(plan(at(10),[],[],true),[]);
  assert.ok(!keys(plan(at(10),rooms.map(r=>({...r,is_retained:true})),[])).includes('quiet-10'));
});
test('occupancy uses nights, distinct rooms and legacy room numbers',()=>{
  const messages=plan(at(10),rooms,[booking,arrival,arrival]);
  assert.ok(!keys(messages).includes('full'));
  assert.ok(keys(messages).includes('last'));
  assert.ok(keys(messages).includes('turnover'));
  const full=plan(at(10),rooms,[arrival,{...arrival,room_id:null,room_number:'2'}]);
  assert.deepEqual(keys(full),['full','salary']);
  assert.equal(full[0].group,'all');
  assert.ok(keys(plan(at(10),[{...rooms[0],is_retained:true},rooms[1]],[arrival])).includes('conflict'));
});
test('departure, balance and caution alerts respect checkout, settlement, refunds and holds',()=>{
  const due={...booking,status:'part-payment',balance:5000,caution_fee_amount:1000,caution_fee_status:'paid'};
  const morning=plan(at(9),rooms,[due],true);
  assert.deepEqual(keys(morning),['checkout','balance','inspection']);
  assert.ok(morning.every(a=>a.body.includes('Rooms: 1')));
  assert.deepEqual(keys(plan(at(13),rooms,[{...due,checked_out:true}],true)),['balance','refund']);
  for(const caution_fee_status of ['hold','refunded']){
    assert.deepEqual(plan(at(13),rooms,[{...due,caution_fee_status,balance:0}],true),[]);
  }
  assert.ok(keys(plan(at(16),rooms,[arrival])).includes('tomorrow'));
  assert.ok(!keys(plan(at(15),rooms,[arrival])).includes('tomorrow'));
});
test('payroll only on days 27 through 30 until recorded',()=>{
  for(let day=26;day<=31;day++){
    const now=at(9,'2026-12-'+day);
    assert.equal(keys(plan(now,[],[])).includes('salary'),day>=27 && day<=30);
    assert.deepEqual(plan(now,[],[],true),[]);
  }
});
test('repeated runs persist once and route each alert to the intended roles',async()=>{
  const saved=[],sent=[];
  function stub(name,exports){
    const id=require.resolve(name);
    require.cache[id]={id,filename:id,loaded:true,exports};
  }
  stub('../config/connectDB',{transaction:fn=>fn({}),query:async sql=>assert.match(sql,/pg_advisory_xact_lock/)});
  stub('../models/RoomNumbers',{findAll:async()=>rooms});
  stub('../models/HotelBooking',{findAll:async()=>[booking]});
  stub('../models/Expense',{findOne:async()=>null});
  stub('../models/User',{findAll:async()=>[1,4,7,5].map(role_id=>({_id:role_id,role_id}))});
  stub('../models/ReceptionPush',{ReceptionAlert:{findAll:async()=>saved,bulkCreate:async rows=>{saved.push(...rows);return rows;}}});
  stub('../services/receptionPush',{notifyReminder:async(rows,users,alert)=>sent.push([alert.eventId.split(":")[1],rows.map(r=>r.userId)])});
  await run(at(10));
  await run(at(10));
  assert.deepEqual(sent,[['reception',[7]],['management',[1,4]],['desk',[1,4,7]]]);
});
