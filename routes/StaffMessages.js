'use strict';
const router=require('express').Router();
const handle=require('express-async-handler');
const {Op}=require('sequelize');
const {createHash}=require('crypto');
const User=require('../models/User');
const {StaffThread:Thread,StaffMessage:Message,ReceptionAlert:Alert}=require('../models/ReceptionPush');
const role=require('../utils/userRole');
const push=require('../services/receptionPush');
const canStart=user=>['ceo','admin'].includes(String(user.roleName).toLowerCase());
const key=id=>createHash('sha256').update('staff:'+id).digest('hex');
const member=(user,id)=>({id,members:{[Op.contains]:[user._id]}});
const validId=n=>Number.isSafeInteger(n)&&n>0&&n<=2147483647;
const preview=text=>Array.from(text).slice(0,125).join('');
const directory=transaction=>User.findAll({where:{status:true},attributes:['_id','name','roleName','role_id'],order:[['name','ASC']],transaction});
router.use(require('../middleware/checkAuthCookie'),(req,res,next)=>{
  res.set('Cache-Control','private, no-store');
  if(req.method!=='GET' && (!req.is('application/json') || req.get('Sec-Fetch-Site')==='cross-site'))return res.sendStatus(403);
  next();
});
router.get('/',(req,res)=>{
  const {roleName,email,name}=req.user;
  res.render(require('path').join(__dirname,'../views/portal/staff-messages.ejs'),{roleName,email,name,canStart:canStart(req.user)});
});
router.get('/list',handle(async(req,res)=>{
  const threads=await Thread.findAll({where:{members:{[Op.contains]:[req.user._id]}},
    attributes:['id','subject','lastMessage','updatedAt'],order:[['updatedAt','DESC']]});
  const unread=await Alert.findAll({where:{userId:req.user._id,read:false,threadId:{[Op.ne]:null}},
    attributes:['threadId'],group:['threadId'],raw:true});
  res.json({threads,unread:unread.map(row=>row.threadId)});
}));
router.get('/staff',handle(async(req,res)=>{
  const id=Number(req.query.thread);
  const thread=validId(id)?await Thread.findOne({where:member(req.user,id)}):null;
  if(!thread && !canStart(req.user))return res.sendStatus(403);
  const skip=new Set(thread?.members||[req.user._id]);
  res.json((await directory()).filter(u=>!skip.has(u._id)).map(u=>({key:key(u._id),name:u.name,role:role(u)})));
}));
router.get('/thread/:id',handle(async(req,res)=>{
  const id=Number(req.params.id);
  if(!validId(id))return res.sendStatus(404);
  const thread=await Thread.findOne({where:member(req.user,id)});
  if(!thread)return res.sendStatus(404);
  const where={threadId:id};
  const before=Number(req.query.before),after=Number(req.query.after);
  if(validId(before))where.id={[Op.lt]:before};
  else if(validId(after))where.id={[Op.gt]:after};
  const rows=await Message.findAll({where,attributes:['id','author','authorId','createdAt','text','hasPhoto'],
    order:[['id',where.id && !before?'ASC':'DESC']],limit:50,raw:true});
  if(!after || before)rows.reverse();
  const people=after||before ? undefined : (await User.findAll({where:{_id:thread.members},attributes:['name']})).map(u=>u.name);
  res.json({subject:thread.subject,people,memberCount:thread.members.length,messages:rows.map(({authorId,...row})=>({...row,mine:authorId===req.user._id}))});
}));
router.get('/photo/:thread/:id',handle(async(req,res)=>{
  const id=Number(req.params.id),threadId=Number(req.params.thread);
  if(!validId(id)||!validId(threadId)||!await Thread.findOne({where:member(req.user,threadId)}))return res.sendStatus(404);
  const row=await Message.findOne({where:{id,threadId},attributes:['photo']});
  if(!row?.photo)return res.sendStatus(404);
  res.set('X-Content-Type-Options','nosniff').type('image/jpeg').send(row.photo);
}));
router.post('/read',handle(async(req,res)=>{
  const {thread,through}=req.body;
  if(!validId(thread)||!validId(through))return res.sendStatus(400);
  await Alert.update({read:true},{where:{threadId:thread,userId:req.user._id,read:false,messageId:{[Op.lte]:through}},hooks:false});
  res.json({ok:true});
}));
router.post('/send',handle(async(req,res)=>{
  const {thread=null,recipients=[],photo=null}=req.body;
  const subject=typeof req.body.subject==='string'?req.body.subject.trim():'';
  const text=typeof req.body.text==='string'?req.body.text.trim():'';
  if(thread===null&&!canStart(req.user))return res.sendStatus(403);
  if((thread!==null&&!validId(thread))||!Array.isArray(recipients)||recipients.some(r=>typeof r!=='string')||
     (thread===null&&(!subject||subject.length>100||!recipients.length||(!text&&!photo)))||
     (!text&&!photo&&!recipients.length)||text.length>2000)return res.sendStatus(400);
  let bytes=null;
  if(photo!==null){
    if(typeof photo!=='string'||photo.length>81920||!/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(photo))return res.sendStatus(400);
    bytes=Buffer.from(photo,'base64');
    if(bytes.length<32||bytes.readUInt16BE(bytes.length-2)!==0xffd9)return res.sendStatus(400);
  }
  const result=await Thread.sequelize.transaction(async transaction=>{
    let current;
    if(thread!==null){
      current=await Thread.findOne({where:member(req.user,thread),transaction,lock:transaction.LOCK.UPDATE});
      if(!current)return {error:404};
    }
    const users=await directory(transaction);
    const members=new Set(current?.members||[req.user._id]);
    const added=users.filter(u=>recipients.includes(key(u._id))&&!members.has(u._id));
    if(added.length!==new Set(recipients).size)return {error:400};
    added.forEach(u=>members.add(u._id));
    const invitation=current && added.length?'Added '+added.map(u=>u.name).join(', '):'';
    const body=[invitation,text].filter(Boolean).join('\n');
    const lastMessage=preview(req.user.name+' · '+(body||'Photo'));
    const values={members:[...members],lastMessage};
    if(current)await current.update(values,{transaction});
    else current=await Thread.create({...values,subject},{transaction});
    const msg=await Message.create({threadId:current.id,authorId:req.user._id,author:req.user.name,
      text:body,photo:bytes,hasPhoto:!!bytes},{transaction});
    const alerts=await Alert.bulkCreate(users.filter(u=>members.has(u._id)&&u._id!==req.user._id).map(u=>({
      userId:u._id,threadId:current.id,messageId:msg.id,title:current.subject,body:lastMessage
    })),{transaction,hooks:false,returning:true});
    return {id:current.id,alerts};
  });
  if(result.error)return res.sendStatus(result.error);
  res.json({thread:result.id});
  push.notifyChat(result.alerts,req.user.name).catch(()=>console.warn('Staff message push unavailable'));
}));
module.exports=router;
