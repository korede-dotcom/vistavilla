'use strict';
const photos=require('./publicPhotos');
module.exports=async function roomDetails(room,special){
 if(!room)return null;
 const plain=room.get?room.get({plain:true}):room.dataValues||room;
 const category=plain.roomcategory||plain.Room;
 if(!category)return null;
 const data=category.get?category.get({plain:true}):category.dataValues||category;
 const roomImages=await photos.roomGallery(plain._id);
 const pricing=special&&(special.dataValues||special);
 return {...plain,roomImages,roomcategory:{...data,picture:roomImages,hasSpecialPrice:Boolean(pricing),...(pricing?{originalPrice:data.price,price:Number(pricing.special_price),pricingEndDate:pricing.end_date}:{})}};
};
