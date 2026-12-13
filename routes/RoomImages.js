'use strict';
const router=require('express').Router(),handler=require('express-async-handler');
const auth=require('../middleware/checkAuthCookie'),User=require('../models/User'),Room=require('../models/RoomNumbers'),Images=require('../models/Images'),cloudinary=require('../repos/cloudinary');
const photos=require('../services/publicPhotos'),policy=require('../utils/publicPhoto');
router.use(auth,handler(async(req,res,next)=>{
 res.set('Cache-Control','no-store');
 const user=await User.findByPk(req.user._id);if(!user||!['ceo','hotelmanager','hotel receptionist'].includes(require('../utils/userRole')(user)))return res.status(403).json({status:false,message:'Hotel staff access required.'});
 const id=req.query.room_id||(req.body||{}).room_id;if(!/^\d+$/.test(String(id)))return res.status(400).json({status:false,message:'Select a room.'});
 req.photoRoom=await Room.findByPk(id);if(!req.photoRoom)return res.status(404).json({status:false,message:'Room not found.'});next();
}));
router.get('/',handler(async(req,res)=>res.json({status:true,data:{images:await Images.findAll({where:{for:'hotelroom',room_id:req.photoRoom._id},order:[['_id','DESC']]})}})));
const upload=cloudinary.createParser(req=>policy.folder()+'/rooms/'+req.photoRoom._id,10);
router.post('/',(req,res,next)=>upload(req,res,error=>{
 if(!error)return next();
 const messages={LIMIT_FILE_SIZE:'Each photo must be 10 MB or smaller.',LIMIT_FILE_COUNT:'Upload up to 10 photos at a time.'};
 console.error('Room photo upload failed',req.photoRoom._id,error.code||error.http_code);
 return res.status(400).json({status:false,message:messages[error.code]||'Photo storage rejected the upload. Use JPEG, PNG or WebP and try again.'});
}),handler(async(req,res)=>{
 if(!req.files||!req.files.length)return res.status(400).json({status:false,message:'Choose room photos to upload.'});
 if(req.files.some(file=>!policy.allowedId(file.filename)||!policy.allowedUrl(file.path))){
  return res.status(502).json({status:false,message:'The upload did not return a public room photo. Check the gallery folder settings.'});
 }
 const created=await Images.bulkCreate(req.files.map(file=>({for:'hotelroom',room_id:req.photoRoom._id,user_id:req.user._id,public_id:file.filename,url:file.path,status:true})),{returning:true});
 photos.invalidate();res.json({status:true,data:{images:created}});
}));
router.delete('/',handler(async(req,res)=>{
 const photo=await Images.findOne({where:{_id:req.body.image_id,room_id:req.photoRoom._id,for:'hotelroom'}});
 if(!photo)return res.status(404).json({status:false,message:'Room photo not found.'});
 try{
  await require('../services/deletePublicPhoto')(photo.url,photo.public_id);
  res.json({status:true,message:'Room photo deleted from Cloudinary and the website.'});
 }catch(error){res.status(400).json({status:false,message:error.message});}
}));
module.exports=router;
