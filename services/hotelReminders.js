'use strict';
const {Op}=require('sequelize');
const {lagosDay,statuses,checkoutAt}=require('../utils/stayWindow');
const {retained}=require('../utils/transferAvailability');
const {audience}=require('../utils/reminderScope');
const DAY=86400000;
function calendar(now) {
  const date=lagosDay(now);
  const start=new Date(date+'T00:00:00+01:00');
  const next=new Date(+start+DAY);
  return {date,start,next,tomorrow:lagosDay(next),hour:Math.floor((now-start)/3600000)};
}

function plan(now,rooms,bookings,salaryRecorded=false) {
  const {date,start,tomorrow,hour}=calendar(now);
  const alerts=[];
  const add=(group,key,title,body)=>alerts.push({group,eventId:'ops:'+group+':'+date+':'+key,title,body});
  const list=rows=>[...new Set(rows.map(b=>b.room_number || 'unassigned'))].sort((a,b)=>String(a).localeCompare(String(b),'en',{numeric:true})).join(', ');
  const remind=(rows,key,title,action)=>{
    if (rows.length) add('desk',key,title,action+'\nRooms: '+list(rows));
  };
  const valid=bookings.filter(b=>statuses.includes(b.status));
  const stays=valid.filter(b=>!b.checked_out);
  const dates=new Map();
  function day(value) {
    const timestamp=+new Date(value);
    if (!dates.has(timestamp)) dates.set(timestamp,lagosDay(new Date(timestamp)));
    return dates.get(timestamp);
  }
  const tonight=stays.filter(b=>day(b.start)<=date && day(b.end)>date);
  const window={start:new Date(+start+12*3600000),end:new Date(+start+36*3600000)};
  const reserved=room=>tonight.some(b=>b.room_id==null ? b.room_number===room.room_number : b.room_id===room._id);
  const available=rooms.filter(r=>!reserved(r) && !retained(r,window));
  if (rooms.length && rooms.every(reserved)) {
    add('all','full','Fully booked tonight','Every room is booked for tonight. Check availability before accepting another stay.');
  }
  if (hour<8 || hour>=21) return alerts;
  if (hour>=10 && hour<=12 && available.length && !valid.some(b=>!b.is_backdated && new Date(b.createdAt)>=start && new Date(b.createdAt)<=now)) {
    add('reception','quiet-'+hour,'No new bookings today',available.length+' room(s) available tonight. Follow up on enquiries and try to secure a booking today.');
  }
  const dom=Number(date.slice(-2));
  if (hour>=9 && dom>=27 && dom<=30 && !salaryRecorded) {
    add('management','salary','Monthly salary reminder','Check payroll, pay outstanding salaries and record the payment under Expenses → Salaries. Verify previous payments first.');
  }
  const departing=stays.filter(b=>day(b.end)===date && now<checkoutAt(b.end));
  remind(departing,'checkout','Checkout today at 11:59 am','Confirm departures or arrange extensions before checkout.');
  if (hour>=16) remind(stays.filter(b=>day(b.end)===tomorrow),'tomorrow','Checkout tomorrow at 11:59 am','Confirm departure plans and check outstanding charges.');
  if (hour>=9) {
    remind(valid.filter(b=>Number(b.balance)>0 && (b.is_part_payment || b.status==='part-payment')),
      'balance','Outstanding part payments','Check Part Payments and collect the remaining balances.');
    const fees=bookings.filter(b=>b.caution_fee_status==='paid' && Number(b.caution_fee_amount)>0);
    const due=fees.filter(b=>b.checked_out || b.status==='cancelled' || (statuses.includes(b.status) && checkoutAt(b.end)<=now));
    remind(due.filter(b=>day(b.end)===date),
      'refund','Caution fees awaiting review','Check inspection records and return refundable caution fees to the customers. Verify each booking before paying.');
    remind(due.filter(b=>day(b.end)!==date),'pending','Unresolved caution fees','Review earlier departures and cancellations. Return any refundable caution fees still outstanding.');
    remind(departing.filter(b=>fees.includes(b)),'inspection','Caution fees at checkout','Inspect these rooms and return refundable fees to the customers at checkout.');
    const arrivals=tonight.filter(b=>day(b.start)===date);
    const turns=arrivals.filter(a=>valid.some(b=>b.room_number===a.room_number && day(b.end)===date && b.id!==a.id));
    remind(turns,'turnover','Same-day room changeovers','Coordinate cleaning between departures and arrivals.');
    remind(rooms.filter(r=>reserved(r) && retained(r,window)),'conflict','Booking overlaps a room hold','Check the hold and arrange a suitable room before arrival.');
    if (available.length===1 && rooms.length>1 && tonight.length) {
      remind(available,'last','One room left tonight','Recheck availability before confirming another booking.');
    }
  }
  return alerts;
}

async function run(now=new Date()) {
  const db=require('../config/connectDB');
  const {ReceptionAlert}=require('../models/ReceptionPush');
  const {date,start,next}=calendar(now);
  const batches=await db.transaction(async transaction=>{
    // One writer across Node workers. Commit the inbox before contacting push providers.
    await db.query('SELECT pg_advisory_xact_lock(791204632)',{transaction});
    const options={transaction,raw:true};
    const rooms=await require('../models/RoomNumbers').findAll({...options,
      attributes:['_id','room_number','is_retained','retained_from','retained_to']});
    const bookings=await require('../models/HotelBooking').findAll({...options,
      attributes:['id','room_id','room_number','start','end','checked_out','status','is_backdated','createdAt','balance','is_part_payment','caution_fee_status','caution_fee_amount'],
      where:{[Op.or]:[
        {start:{[Op.lt]:new Date(+next+DAY)},end:{[Op.gte]:start}},
        {createdAt:{[Op.gte]:start}},
        {balance:{[Op.gt]:0},[Op.or]:[{is_part_payment:true},{status:'part-payment'}]},
        {caution_fee_status:'paid',caution_fee_amount:{[Op.gt]:0}}
      ]}});
    const salary=Number(date.slice(-2))>=27 && await require('../models/Expense').findOne({...options,attributes:['_id'],
      where:{category:'salaries',expense_date:{[Op.between]:[new Date(date.slice(0,7)+'-01T00:00:00+01:00'),now]}}});
    const alerts=plan(now,rooms,bookings,Boolean(salary));
    if (!alerts.length) return [];
    const saved=await ReceptionAlert.findAll({...options,attributes:['eventId'],where:{eventId:alerts.map(a=>a.eventId)}});
    const pending=alerts.filter(a=>!saved.some(s=>s.eventId===a.eventId));
    if (!pending.length) return [];
    const users=await require('../models/User').findAll({...options,attributes:['_id','role_id'],where:{status:true}});
    const batches=[];
    for (const {group,...alert} of pending) {
      const recipients=users.filter(u=>{
        const access=audience(u);
        if (group==='all') return true;
        if (group==='desk') return access==='desk' || access==='management';
        if (group==='reception') return access==='desk';
        return group==='management' && access==='management';
      });
      if (!recipients.length) continue;
      const rows=await ReceptionAlert.bulkCreate(recipients.map(u=>({...alert,userId:u._id})),{transaction,hooks:false,returning:true});
      batches.push({alert,rows,recipients});
    }
    return batches;
  });
  for (const {alert,rows,recipients} of batches) {
    await require('./receptionPush').notifyReminder(rows,recipients,alert);
  }
}
module.exports={plan,run};
