'use strict';
const {Op}=require('sequelize');
const {statuses,lagosDay}=require('../utils/stayWindow');

function noonDay(value,roundUp){
 const instant=new Date(value);
 const day=lagosDay(instant);
 const noon=new Date(day+'T12:00:00+01:00');
 if(roundUp && instant>noon) noon.setUTCDate(noon.getUTCDate()+1);
 if(!roundUp && instant<noon) noon.setUTCDate(noon.getUTCDate()-1);
 return lagosDay(noon);
}

module.exports=async function roomCalendar(room,now=new Date()){
 const today=lagosDay(now);
 const ranges=[];
 if(room){
  const bookings=await require('../models/HotelBooking').findAll({
   attributes:['start','end'],raw:true,
   where:{category_id:room.category_id,status:{[Op.in]:statuses},checked_out:false,
    end:{[Op.gt]:new Date(today+'T12:00:00+01:00')},
    [Op.or]:[{room_id:room._id},{room_id:null,room_number:room.room_number}]}
  });
  for(const booking of bookings){
   const start=lagosDay(new Date(booking.start)),end=lagosDay(new Date(booking.end));
   if(end>today && start<end) ranges.push([start,end]);
  }
  if(room.is_retained){
   ranges.push(room.retained_from && room.retained_to
    ? [noonDay(room.retained_from,false),noonDay(room.retained_to,true)]
    : [today,null]);
  }
 }
 return {today,ranges:ranges.sort(([a],[b])=>a.localeCompare(b))};
};
