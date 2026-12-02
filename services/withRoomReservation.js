'use strict';
const db=require('../config/connectDB'),Rooms=require('../models/RoomNumbers');
const findBookingConflict=require('./findBookingConflict');
module.exports=(category_id,room_number,window,save)=>db.transaction(async transaction=>{
 const room=await Rooms.findOne({where:{category_id,room_number},transaction,lock:transaction.LOCK.UPDATE});
 if(!room)throw Error('Room not found.');
 if(require('../utils/transferAvailability').retained(room,window))throw Error('This room is retained for these dates.');
 const conflict=await findBookingConflict(room,window,transaction);
 if(conflict)throw Error(findBookingConflict.message(room,conflict));
 return save(room,transaction);
});
