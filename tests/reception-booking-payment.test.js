'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Op}=require('sequelize');

let writes=[];
let reservations=[];
const transaction={};
function stub(name,exports){
 const filename=require.resolve(name);
 require.cache[filename]={id:filename,filename,loaded:true,exports};
}
function save(kind,data,{transaction:activeTransaction}){
 assert.equal(activeTransaction,transaction);
 writes.push({kind,data});
 return {...data,id:1,_id:2};
}
const next=(req,res,done)=>done();
stub('../middleware/checkAuthCookie',next);
stub('../repos/cloudinary',{idsParser:next});
stub('../repos/PricingConfig-repo',{getPriceForCategory:async()=>({price:50000})});
stub('../models/Room',{findOne:async()=>({number_of_guests:2})});
stub('../models/RoomNumbers',{findOne:async()=>({_id:1,category_id:'1',room_number:'101',room_name:'Cardiff 1',status:true})});
stub('../models/HotelBooking',{
 findAll:async({where})=>reservations.filter(row=>where[Op.or].some(identity=>
  Object.entries(identity).every(([field,value])=>row[field]===value)
 )&&row.start<where.start[Op.lt]&&row.end>where.end[Op.gt]),
 create:async(...args)=>save('booking',...args)
});
stub('../models/PartPayment',{create:async(...args)=>save('ledger',...args)});
stub('../models/PaymentHistory',{create:async(...args)=>save('payment',...args)});
stub('../utils/sendEmail',()=>{});
stub('../services/withRoomReservation',async(category,room,window,record)=>{
 return record({_id:1,room_number:room,room_name:'Suite'},transaction);
});

const router=require('../routes/Paystack');
function book(fields={}){
 return new Promise((resolve,reject)=>{
  const req={method:'POST',url:'/paystack/initialize/reception',headers:{},user:{name:'Reception'},body:{
   start:'2099-01-01',end:'2099-01-02',category_id:'1',room_number:'101',mode:'Cash',
   discount_type:'percentage',discount_value:'10',guest_count:'4',extra_guest_charge:'5000.50',
   is_part_payment:'true',amount_paid:'100025',...fields
  }};
  const res={statusCode:200,status(code){this.statusCode=code;return this;},json(data){resolve({http:this.statusCode,...data});}};
  router.handle(req,res,error=>reject(error||Error('No response')));
 });
}
test('reception records the selected guest count, extra charge and sub-50% payment',async()=>{
 writes=[];
 const result=await book();
 assert.equal(result.status,true);assert.equal(result.data.balance,49000.25);
 const [booking,ledger,payment]=writes.map(entry=>entry.data);
 assert.equal(booking.guest_count,4);assert.equal(booking.extra_guest_charge,500050);
 assert.equal(booking.price_subtotal,5000000);assert.equal(booking.discount_total,500000);
 assert.equal(booking.amount,5000050);assert.equal(booking.status,'part-payment');
 assert.equal(ledger.total_amount,booking.amount);assert.equal(ledger.balance,4900025);
 assert.equal(payment.payment_amount,100025);
});
test('a full amount settles the booking and excessive payments leave no records',async()=>{
 writes=[];
 const full=await book({amount_paid:'5000050'});
 assert.equal(full.data.balance,0);assert.equal(full.data.booking.status,'success');
 assert.deepEqual(writes.map(entry=>entry.kind),['booking']);
 writes=[];
 const overpaid=await book({amount_paid:'5000051'});
 assert.equal(overpaid.http,400);assert.equal(writes.length,0);
});
test('reception can record a two-night future stay between checkout and the next arrival',async()=>{
 const reservation=(reference_id,room_id,start,end)=>({
  reference_id,room_id,category_id:'1',room_number:'101',start:new Date(start),end:new Date(end)
 });
 reservations=[
  reservation('DEPARTURE',1,'2099-12-02T12:00:00+01:00','2099-12-03T14:00:00+01:00'),
  reservation('NEXT',1,'2099-12-06T12:00:00+01:00','2099-12-07T12:00:00+01:00'),
  reservation('OTHER-ROOM',2,'2099-12-03T12:00:00+01:00','2099-12-05T12:00:00+01:00')
 ];
 writes=[];
 const result=await book({start:'2099-12-03',end:'2099-12-05',is_part_payment:'false'});
 assert.equal(result.status,true);
 assert.equal(writes[0].data.night,2);
 assert.equal(writes[0].data.checked_in,false);
 assert.equal(writes[0].data.start.toISOString(),'2099-12-03T11:00:00.000Z');
 writes=[];
 const overlap=await book({start:'2099-12-05',end:'2099-12-07'});
 assert.equal(overlap.reference_id,'NEXT');
 assert.match(overlap.message,/2099-12-06.*2099-12-07/);
 assert.equal(writes.length,0);
});
