'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {Op} = require('sequelize');
function stub(path, exports) {
  const filename = require.resolve(path);
  require.cache[filename] = {filename,loaded:true,exports};
}
let booking, conflicts, ledger, revision;
const transaction = {LOCK:{UPDATE:'UPDATE'}};
stub('../config/connectDB',{transaction:fn=>fn(transaction)});
stub('../models/HotelBooking',{
  findOne:async()=>booking,
  findAll:async({where})=>{
    assert.equal(where.id[Op.ne],booking.id);
    return conflicts;
  }
});
stub('../models/RoomNumbers',{findAll:async({where,lock})=>{
  if(where._id) assert.equal(lock,'UPDATE');
  return [1,2,3].filter(id=>!where._id||id===where._id).map(id=>({
    _id:id,room_name:'Suite '+id,room_number:String(id),category_id:id,is_retained:id===3
  }));
}});
stub('../models/Room',{findAll:async()=>[1,2,3].map(_id=>({_id,category_name:'Category '+_id}))});
stub('../models/PartPayment',{update:async data=>{ledger=data;}});
stub('../models/BookingRevision',{create:async data=>{revision=data;}});
const {reschedule,minimum} = require('../services/rescheduleBooking');
const input={start:'2099-01-02',room_id:'2',expected_version:'2098-12-01T00:00:00.000Z'};
const move=(data={},preview=false)=>reschedule('B',{...input,...data},{name:'Staff',_id:1},preview);
test.beforeEach(()=>{
  booking={id:7,booked_from:'reception',branch_id:1,status:'part-payment',room_id:1,
    start:new Date('2099-01-01'),end:new Date('2099-01-03'),night:2,updatedAt:new Date(input.expected_version),
    amount:50000,amount_paid:30000,balance:20000,update(data){Object.assign(this,data);}};
  ledger=revision=null;
  conflicts=[{room_id:null,room_number:'1',category_id:1,start:'2099-01-03',end:'2099-01-04'}];
});
test('arrival today after Lagos noon can be moved with no payment changes',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2099-01-01T12:30:00Z')});
  assert.equal(minimum(booking),'2099-01-01');
  const preview=await move({},true);
  assert.deepEqual(preview.rooms.map(r=>r.id),[2]);
  assert.equal(preview.end,'2099-01-04');
  assert.equal(revision,null);
  await move({amount:0,night:5});
  assert.equal(booking.room_id,2);
  assert.equal(ledger.end_date.toISOString(),'2099-01-04T11:00:00.000Z');
  assert.equal(ledger.room_number,'2');
  assert.equal(ledger.amount_paid,undefined);
  assert.deepEqual([revision.after.total,revision.after.amount_paid,revision.after.balance],[50000,30000,20000]);
  assert.equal(revision.amount_paid_now,0);
});
test('rechecks conflicts on save and allows current room on different dates',async()=>{
  conflicts=[];
  assert.equal((await move({},true)).rooms[0].current,true);
  conflicts=[{room_id:2,start:'2099-01-03',end:'2099-01-05'}];
  await assert.rejects(move(),/unavailable/);
  await assert.rejects(move({room_id:'3'}),/unavailable/);
  assert.equal(revision,null);
  await move({room_id:'1',start:'2099-02-28'});
  assert.equal(booking.end.toISOString(),'2099-03-02T11:00:00.000Z');
});
test('rejects stale, invalid, earlier and ineligible moves',async()=>{
  for(const start of ['2099-01-01','2098-12-31','2099-02-29']) await assert.rejects(move({start}));
  await assert.rejects(move({expected_version:'old'}),/changed/);
  const original=booking;
  for(const change of [{checked_in:true},{checked_out:true},{booked_from:'web-online'},{status:'cancelled'}]){
    booking={...original,...change};
    await assert.rejects(move(),/awaiting/);
  }
});
test('later arrival today keeps the same room and checkout after noon and records history',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2099-01-01T21:30:00Z')});
  const today={start:'2099-01-01',room_id:'1'};
  const preview=await move(today,true);
  assert.equal(preview.sameDay,true);
  assert.equal(preview.rooms[0].name,'Suite 1');
  assert.equal(preview.rooms[0].current,true);
  assert.equal(preview.end,'2099-01-03');
  await move(today);
  assert.equal(revision.reason,'Later arrival today at no charge');
  assert.equal(revision.amount_paid_now,0);
  assert.equal(booking.room_id,1);
  assert.equal(booking.balance,20000);
  t.mock.timers.tick(2*3600000);
  await assert.rejects(move(today),/on or after/);
});
