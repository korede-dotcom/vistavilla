'use strict';
const {randomUUID}=require('crypto');
const db=require('../config/connectDB'),Booking=require('../models/HotelBooking'),Rooms=require('../models/RoomNumbers'),Log=require('../models/ActivityLog');
const {Op}=require('sequelize'),stay=require('../utils/stayWindow');
const {currentWhere, roomKey} = require('./currentStays');

async function pickUpStays(now) {
 const where = currentWhere(now);
 const stays = await Booking.findAll({where, attributes:['id','room_id','room_number','checked_in']});
 if (!stays.length) return;
 const rooms = await Rooms.findAll({attributes:['_id','room_number','status'], raw:true});
 const byId = new Map(rooms.map(room => [room._id,room]));
 const byNumber = new Map(rooms.map(room => [room.room_number,room]));
 for (const candidate of stays) {
  const roomState = candidate.room_id == null ? byNumber.get(candidate.room_number) : byId.get(candidate.room_id);
  if (!roomState || (candidate.checked_in && roomState.status)) continue;
  await db.transaction(async transaction => {
   const options = {transaction, lock:transaction.LOCK.UPDATE};
   const booking = await Booking.findOne({where:{id:candidate.id,...where}, ...options});
   if (!booking) return;
   const room = await Rooms.findOne({where:roomKey(booking), ...options});
   if (!room) return;
   if (!room.status) await room.update({status:true}, {transaction});
   if (booking.checked_in) return;
   const stayEventId=randomUUID();
   await booking.update({checked_in:true, checked_in_by:'System'}, {transaction,stayEventId,automaticStay:'check-in'});
   await Log.create({request_id:stayEventId,actor_name:'System', action:'update', resource:'hotelbooking',
    record_id:String(booking.id), description:'Automatically checked in booking '+booking.reference_id+' for Room '+room.room_number,
    outcome:'success', fields:['checked_in','checked_in_by']}, {transaction});
  });
 }
}

module.exports=async function releaseRooms(now=new Date()){
 // Include all missed prior days and today's persisted noon checkout timestamps.
 const limit=new Date(stay.lagosDay(now)+'T23:59:59.999+01:00');
 const candidates=await Booking.findAll({where:{checked_out:false,status:{[Op.in]:stay.statuses},end:{[Op.lte]:limit}},attributes:['id','end'],order:[['id','ASC']]});
 let released=0;
 for(const candidate of candidates){
  if(stay.checkoutAt(candidate.end)>now)continue;
  await db.transaction(async transaction=>{
   const options={transaction,lock:transaction.LOCK.UPDATE};
   const booking=await Booking.findOne({where:{id:candidate.id},...options});
   if(!booking||booking.checked_out||!stay.statuses.includes(booking.status)||stay.checkoutAt(booking.end)>now)return;
   const room=await Rooms.findOne({where:booking.room_id?{_id:booking.room_id}:{room_number:booking.room_number},...options});
   const stayEventId=randomUUID();
   await booking.update({checked_out:true},{transaction,stayEventId,automaticStay:'checkout'});
   let occupied=true;
   if(room){
    const active=await Booking.findOne({where:{[Op.and]:[currentWhere(now)],
     [Op.or]:[{room_id:room._id},{room_id:null,room_number:room.room_number}]},transaction});
    occupied=Boolean(active);
    if(room.status!==occupied)await room.update({status:occupied},{transaction});
   }
   await Log.create({request_id:stayEventId,actor_name:'System',action:'update',resource:'hotelbooking',record_id:String(booking.id),description:`Automatically checked out ${booking.guest_name} from Room ${booking.room_number} (${booking.reference_id}) at the 11:59 AM Lagos checkout deadline. ${occupied?'Room occupancy preserved.':'Room released.'} Payment balances unchanged.`,outcome:'success',fields:['checked_out']},{transaction});
   released++;
  });
 }
 await pickUpStays(now);
 return released;
};
