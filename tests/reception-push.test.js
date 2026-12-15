'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('events');
const {randomBytes,createECDH} = require('crypto');
const webpush = require('web-push');
const fs = require('fs'), vm = require('vm');
function stub(name,exports) {
  const filename=require.resolve(name);
  require.cache[filename]={id:filename,filename,loaded:true,exports};
}
const removed=[];
const subscription={endpoint:'https://fcm.googleapis.com/fcm/send/example',
  keys:{auth:randomBytes(16).toString('base64url'),p256dh:createECDH('prime256v1').generateKeys().toString('base64url')}};
stub('../models/ReceptionPush',{
  ReceptionAlert:{bulkCreate:async rows=>assert.deepEqual(rows.map(row=>row.userId),[1,4,9]),
    count:async({where})=>where.userId+1},
  PushKey:{findOrCreate:async ({defaults})=>[defaults]},
  PushDevice:{findAll:async()=>[1,4,7,8,9].map(id=>({id,userId:id,subscription:{...subscription,endpoint:subscription.endpoint+id}})),
    destroy:async({where})=>removed.push(where.id)}
});
stub('../models/User',{findAll:async()=>[1,4,7,8,9].map(id=>({_id:id,role_id:id>=8?1:id,status:id!==8}))});
stub('../models/ActivityLog',{create:async()=>{}});
const push=require('../services/receptionPush');
test('accepts valid browser keys and rejects untrusted destinations',()=>{
  assert.deepEqual(push.subscription(subscription),subscription);
  assert.equal(push.subscription({...subscription,endpoint:'https://example.com'}),null);
  assert.equal(push.subscription({...subscription,keys:{}}),null);
});
test('sends encrypted requests only to active managers and CEO, removes invalid or expired devices',async t=>{
  const sent=[];
  t.mock.method(webpush,'sendNotification',async (sub,payload,options)=>{
    const request=webpush.generateRequestDetails(sub,payload,options);
    assert.ok(request.headers.Authorization);
    assert.equal(JSON.parse(payload).unread,Number(sub.endpoint.slice(-1))+1);
    sent.push(sub.endpoint.slice(-1));
    if(sub.endpoint.endsWith('9'))throw {statusCode:410};
  });
  await push.deliver({title:'New booking'});
  assert.deepEqual(sent.sort(),['1','4','9']);
  assert.deepEqual(removed.sort(),[7,8,9]);
});
test('one notification for committed receptionist booking and its payment, no guest data or polling alerts',async()=>{
  const audit=require('../middleware/activityAudit'),hooks={},messages=[],commits=[];
  audit.install({addHook:(key,fn)=>hooks[key]=fn},{...push,deliver:async msg=>messages.push(msg)});
  const req={method:'POST',originalUrl:'/paystack/initialize/reception',user:{roleName:'hotel receptionist',name:'Ada'}};
  const completed=new Promise(resolve=>{
    const response=new EventEmitter();response.statusCode=200;
    audit.middleware(req,response,async()=>{
      for (const name of ['partpayment','hotelbooking']) {
        await hooks.afterCreate({constructor:{name},changed:()=>[],get:()=>({guest_name:'Private',status:'success',booked_from:'reception'})},
          {transaction:{afterCommit:fn=>commits.push(fn)}});
      }
      assert.equal(req.receptionChanges,undefined);
      commits.forEach(fn=>fn());
      response.emit('finish');
      setImmediate(resolve);
    });
  });
  await completed;
  assert.equal(messages.length,1);
  assert.equal(messages[0].body,'Ada created a booking.');
  assert.equal(push.activity({...req,method:'GET',receptionChanges:[]},false),undefined);
  assert.equal(push.activity({...req,user:{roleName:'ceo',name:'Director'}},false).title,'New booking');
});
test('notification tap opens only the portal activity log',async()=>{
  const handlers={};let target,shown;
  vm.runInNewContext(fs.readFileSync('views/sw.js','utf8'),{self:{
    addEventListener:(key,fn)=>handlers[key]=fn,
    registration:{showNotification:title=>shown=title},clients:{openWindow:path=>target=path}
  }});
  handlers.push({data:{json:()=>({title:'New booking'})},waitUntil(){}});
  handlers.notificationclick({notification:{close(){}},waitUntil(){}});
  assert.equal(shown,'New booking');
  assert.equal(target,'/portal/activity-logs');
});
test('alerts require opt-in, support denial, and can be disabled on this device',async()=>{
  const button={}, testButton={}, feedback={}, calls=[];
  const key=webpush.generateVAPIDKeys().publicKey;
  let permission='denied';
  const registration={pushManager:{
    getSubscription:async()=>null,
    subscribe:async options=>{
      assert.equal(options.applicationServerKey.length,65);
      return {...subscription,unsubscribe:async()=>calls.push('unsubscribe')};
    }
  }};
  await vm.runInNewContext(fs.readFileSync('views/js/reception-alerts.js','utf8'),{
    document:{getElementById:id=>id==='reception-alerts'?button:id==='test-reception-alerts'?testButton:feedback},
    window:{isSecureContext:true,Notification:{},PushManager:{}},
    navigator:{serviceWorker:{register:async()=>registration,ready:Promise.resolve(registration)}},
    Notification:{requestPermission:async()=>permission},atob,
    fetch:async url=>{
      calls.push(url);
      return {ok:true,json:async()=>({publicKey:key,enabled:true,accepted:true})};
    }
  });
  assert.equal(testButton.disabled,true);
  assert.equal(button.textContent,'Enable alerts');
  await button.onclick();
  assert.match(feedback.textContent,/Allow notifications/);
  permission='granted';
  await button.onclick();
  assert.equal(button.textContent,'Disable alerts');
  assert.equal(testButton.disabled,false);
  await testButton.onclick();
  assert.match(feedback.textContent,/Test sent/);
  await button.onclick();
  assert.deepEqual(calls,['/portal/reception-push','/portal/reception-push/enable','/portal/reception-push/test','/portal/reception-push/disable','unsubscribe']);
});
test('only the CEO can test a subscription saved to their own account',async t=>{
  stub('../middleware/checkAuthCookie',(req,res,next)=>next());
  const router=require('../routes/ReceptionPush');
  const devices=require('../models/ReceptionPush').PushDevice;
  devices.findOne=async({where})=>{
    assert.equal(where.id,push.deviceId(subscription.endpoint));
    return where.userId===1 ? {subscription} : null;
  };
  const send=t.mock.method(webpush,'sendNotification',async()=>{});
  function request(roleName,_id) {
    return new Promise((resolve,reject)=>{
      router.handle({method:'POST',url:'/test',body:subscription,user:{roleName,_id},
        is:()=>true,get:()=>'same-origin'}, {set(){},sendStatus:resolve,json:resolve},reject);
    });
  }
  assert.equal(await request('hotelmanager',1),403);
  assert.deepEqual(await request('ceo',2),{enabled:false});
  assert.deepEqual(await request('ceo',1),{enabled:true,accepted:true});
  assert.equal(send.mock.callCount(),1);
  assert.equal(send.mock.calls[0].arguments[0],subscription);
});
test('inbox and mark-all-read use the signed-in account and preserve newer alerts', async()=>{
  const {Op}=require('sequelize');
  const {ReceptionAlert}=require('../models/ReceptionPush');
  const router=require('../routes/ReceptionPush');
  ReceptionAlert.findAll=async opts=>{
    assert.deepEqual(opts.where,{userId:4});
    assert.equal(opts.limit,30);
    return [{id:12}];
  };
  ReceptionAlert.count=async opts=>{
    assert.deepEqual(opts.where,{userId:4,read:false});
    return 2;
  };
  let updated;
  ReceptionAlert.update=async (values,opts)=>{updated={values,where:opts.where};};
  const request=(method,url,body)=>new Promise((resolve,reject)=>{
    router.handle({method,url,user:{roleName:'hotelmanager',_id:4},body,
      is:()=>true,get:()=>'same-origin'}, {set(){},sendStatus:resolve,json:resolve},reject);
  });
  assert.deepEqual(await request('GET','/inbox'),{items:[{id:12}],unread:2});
  assert.equal(await request('POST','/read',{through:-1}),400);
  await request('POST','/read',{through:12,userId:1});
  assert.deepEqual(updated,{values:{read:true},where:{userId:4,read:false,id:{[Op.lte]:12}}});
});
test('service worker updates the home screen badge on reception pushes',async()=>{
  const handlers={}, promises=[];
  let count;
  vm.runInNewContext(fs.readFileSync('views/sw.js','utf8'),{self:{
    addEventListener:(key,fn)=>handlers[key]=fn,
    registration:{showNotification:async()=>{}},clients:{matchAll:async()=>[]},
    navigator:{setAppBadge:async n=>{count=n;}}
  }});
  handlers.push({data:{json:()=>({unread:7})},waitUntil:p=>promises.push(p)});
  await Promise.all(promises);
  assert.equal(count,7);
});
