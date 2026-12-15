'use strict';
const {AsyncLocalStorage}=require('async_hooks');
const {randomUUID}=require('crypto');
const context=new AsyncLocalStorage();
const Log=require('../models/ActivityLog');
const words=require('../utils/activityDescription');
const alerts=require('../utils/alertDetails');
const auditFields=[...new Set([...words.allowed,...alerts.fields])];
const capture=row=>({...alerts.snapshot(row),...words.safeRecord(row)});
function metadata(){
 const req=context.getStore();const user=req&&req.user;
 return {actor_id:user?String(user._id):null,actor_name:user?user.name:'System / anonymous',actor_role:user?user.roleName:null,
 request_id:req?req.auditId:null,method:req?req.method:null,path:req?req.auditPath:null};
}
function cleanFields(fields){return (fields||[]).filter(field=>!['password','token','jwtToken','reset_token'].some(secret=>String(field).toLowerCase().includes(secret.toLowerCase())));}
let push;
exports.middleware=(req,res,next)=>context.run(req,()=>{
 req.auditId=randomUUID();req.auditPath=(req.originalUrl||req.path||'').split('?')[0].slice(0,255);let rejected=false;
 const json=res.json;
 res.json=function(body){if(body&&body.status===false)rejected=true;return json.call(this,body);};
 res.once('finish',()=>{
  // Query strings, request bodies, cookies and secrets are intentionally excluded.
  // Background inbox refreshes are not staff page visits.
  if(req.method==='GET' && req.auditPath==='/portal/reception-push/inbox' && res.statusCode===200)return;
  const actor=metadata();
  if(push && req.receptionChanges?.length){
   Promise.resolve().then(()=>{
    const message=push.activity(req,rejected||res.statusCode>=400);
    if(message)return push.deliver(message);
   }).catch(()=>console.warn('Reception notifications unavailable'));
  }
  Log.create({...actor,description:words.requestDescription(req.method,req.auditPath,rejected||res.statusCode>=400),action:req.method==='GET'?'view':'request',resource:'HTTP',outcome:rejected||res.statusCode>=400?'failed':String(res.statusCode),fields:[]})
   .catch(error=>console.error('Activity request log failed:',error.message));
 });
 next();
});
exports.install=(db,notifications)=>{
 push=notifications;
 if(db.vistavillaAuditInstalled)return;
 db.vistavillaAuditInstalled=true;
 async function record(action,model,id,fields,options,data={},previous={}){
  if(['activity_log','push_key','push_device','reception_alert'].includes(model))return;
  const req=context.getStore();
  const eventId = options.automaticStay ? randomUUID() : req?.auditId;
  if (push && (req || options.automaticStay)) {
   const change = {
    action:action.replace(/_many$/,''), resource:model, fields,
    detail:alerts.snapshot(data), before:alerts.snapshot(options.postponedFrom || previous), postponed:!!options.postponedFrom,
    source:data.booked_from, status:data.status, previousStatus:previous.status,
    feeStatus:data.caution_fee_status, imageType:data.for,
    stockAdded:model==='Drink' && Number(data.totalStock) > Number(action==='create' ? 0 : previous.totalStock)
   };
   const remember = () => {
    if (model==='hotelbooking' && options.automaticStay) {
     const arriving = options.automaticStay==='check-in';
     const summary = alerts.stay(data);
     const title = arriving ? 'Automatic check-in' : 'Automatic checkout';
     const body = 'System checked '+(arriving?'in':'out')+' a booking.'+(summary?'\n'+summary:'');
     // Delivery failures must not interrupt the scheduler or delay the next room.
     Promise.resolve().then(()=>push.deliver({title,body,tag:eventId}))
      .catch(()=>console.warn('Automatic stay alert unavailable'));
    } else if (req) {
     (req.receptionChanges ||= []).push(change);
    }
   };
   if(options.transaction)options.transaction.afterCommit(remember);
   else remember();
  }
  const bookingModel=db.models&&db.models.hotelbooking;
  if(['booking_revision','stay_extension'].includes(model)&&data.booking_id&&!data.guest_name&&bookingModel&&typeof bookingModel.findByPk==='function'){
   const booking=await bookingModel.findByPk(data.booking_id,{attributes:['guest_name','room_number','reference_id'],transaction:options.transaction,raw:true});
   if(booking)data={...data,...words.safeRecord(booking)};
  }
  const description=model==='hotelbooking' && action==='update' && options.postponedFrom
   ? words.postponement(options.postponedFrom,data)
   : words.description(action,model,data,fields,id);
  await Log.create({...metadata(),request_id:eventId || null,action,description,resource:model,record_id:id==null?null:String(id),outcome:'success',fields:cleanFields(fields)},options.transaction?{transaction:options.transaction}:{});
 }
 for(const [hook,action] of [['afterCreate','create'],['afterUpdate','update'],['afterDestroy','delete']]) {
  db.addHook(hook,async(instance,options)=>{
   const model=instance.constructor.name;
   const raw=instance.get({plain:true});
   const data=capture(raw);
   if(options.postponedFrom)Object.assign(data,{start:instance.get('start'),end:instance.get('end')});
   await record(action,model,instance.get(instance.constructor.primaryKeyAttribute),instance.changed()||[],options,data,
    Object.fromEntries(['status','totalStock','start','end','retained_from','retained_to'].map(key=>[key,instance.previous?.(key)])));
  });
 }
 for(const hook of ['beforeBulkUpdate','beforeBulkDestroy']){
  db.addHook(hook,async options=>{
   const model=options.model;
   if(!model||model.name==='activity_log'||!model.rawAttributes||typeof model.findAll!=='function')return;
   const attributes=auditFields.filter(key=>model.rawAttributes[key]);
   if(!attributes.length)return;
   const rows=await model.findAll({where:options.where,attributes,transaction:options.transaction,limit:100,raw:true});
   options.vistavillaAuditRecords=rows.map(capture);
  });
 }
 for(const [hook,action] of [['afterBulkCreate','create_many'],['afterBulkUpdate','update_many'],['afterBulkDestroy','delete_many']]){
  db.addHook(hook,async(first,second)=>{
   const options=second||first;const model=options.model||(Array.isArray(first)&&first[0]&&first[0].constructor);
   if(model) {
    const where=options.where||{};
    const id=where.id||where._id||where.reference_id||where.booking_id;
    const records=Array.isArray(first)?first.map(instance=>capture(instance.get?instance.get({plain:true}):instance)):options.vistavillaAuditRecords;
    if(records&&records.length){
     for(const row of records)await record(action,model.name,row.id||row._id||id,Object.keys(options.attributes||{}),options,{...row,...capture(options.attributes||{})},row);
    }else if(!records)await record(action,model.name,['string','number'].includes(typeof id)?id:null,Object.keys(options.attributes||{}),options,capture(options.attributes||{}));
   }
  });
 }
};
exports.cleanFields=cleanFields;
