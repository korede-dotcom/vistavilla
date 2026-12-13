'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Op}=require('sequelize');
const calendar=require('../services/roomCalendar');
const model=require.resolve('../models/HotelBooking');
let query;
require.cache[model]={id:model,filename:model,loaded:true,exports:{findAll:async options=>{
 query=options;
 return [{start:'2026-12-17T23:30:00Z',end:'2026-12-21T11:00:00Z',guest:'private'}];
}}};
const room={_id:3,category_id:2,room_number:'003'};
const now=new Date('2026-12-12T23:30:00Z');
test('room calendar exposes only Lagos dates and matches active bookings including legacy numbers',async()=>{
 assert.deepEqual(await calendar(room,now),{today:'2026-12-13',ranges:[['2026-12-18','2026-12-21']]});
 assert.deepEqual(query.attributes,['start','end']);
 assert.deepEqual(query.where[Op.or],[{room_id:3},{room_id:null,room_number:'003'}]);
 assert.equal(query.where.category_id,2);
 assert.equal(query.where.checked_out,false);
 assert.deepEqual(query.where.status[Op.in],require('../utils/stayWindow').statuses);
});
test('room holds block all overlapping nights and category searches stay unrestricted',async()=>{
 const held={...room,is_retained:true,retained_from:'2026-12-15T09:00:00+01:00',retained_to:'2026-12-16T13:00:00+01:00'};
 assert.deepEqual((await calendar(held,now)).ranges[0],['2026-12-14','2026-12-17']);
 assert.deepEqual((await calendar({...room,is_retained:true},now)).ranges[0],['2026-12-13',null]);
 assert.deepEqual((await calendar(null,now)).ranges,[]);
});
