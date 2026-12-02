'use strict';
const Booking=require('../models/HotelBooking'),stay=require('../utils/stayWindow');
const {Op}=require('sequelize');
module.exports=async(room,window,transaction)=>{
 const where={[Op.or]:[
  {room_id:room._id},
  {room_id:null,category_id:room.category_id,room_number:room.room_number}
 ]};
 const candidates=await Booking.findAll({where:{...where,...stay.overlap(window)},...(transaction?{transaction}:{})});
 // Older model hooks shifted noon based on the host timezone. Compare stay days
 // against the agreed Lagos checkout deadline without rewriting payment/history records.
 return candidates.find(booking=>stay.overlapsDates(booking,window))||null;
};

module.exports.message=(room,booking)=>{
 const start=stay.lagosDay(new Date(booking.start));
 const end=stay.lagosDay(new Date(booking.end));
 return `Room ${room.room_name || room.room_number} has a reservation from ${start} through checkout on ${end} (reference ${booking.reference_id}). Choose dates outside that stay or select another room.`;
};
