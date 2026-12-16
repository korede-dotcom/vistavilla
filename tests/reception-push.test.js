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
  ReceptionAlert:{bulkCreate:async rows=>{
    assert.deepEqual(rows.map(row=>row.userId),[1,4,9]);
    assert.ok(rows.every(row=>row.eventId==='booking-event'));
    return rows.map(row=>({...row,id:row.userId+100}));
  },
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
test('sends encrypted requests only to active managers and CEO, preserves staff subscriptions and removes expired devices',async t=>{
  const sent=[];
  t.mock.method(webpush,'sendNotification',async (sub,payload,options)=>{
    const request=webpush.generateRequestDetails(sub,payload,options);
    assert.ok(request.headers.Authorization);
    assert.equal(request.headers.Urgency,'high');
    assert.equal(JSON.parse(payload).unread,Number(sub.endpoint.slice(-1))+1);
    assert.equal(JSON.parse(payload).alertId,Number(sub.endpoint.slice(-1))+100);
    sent.push(sub.endpoint.slice(-1));
    if(sub.endpoint.endsWith('9'))throw {statusCode:410};
  });
  await push.deliver({title:'New booking',tag:'booking-event'});
  assert.deepEqual(sent.sort(),['1','4','9']);
  assert.deepEqual(removed.sort(),[9]);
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
test('notification tap links to the saved alert with a fallback for test alerts',async()=>{
  const handlers={};let target,shown,data;
  vm.runInNewContext(fs.readFileSync('views/sw.js','utf8'),{self:{
    addEventListener:(key,fn)=>handlers[key]=fn,
    registration:{showNotification:(title,opts)=>{shown=title;data=opts.data;}},clients:{openWindow:path=>target=path}
  }});
  handlers.push({data:{json:()=>({title:'New booking',alertId:12})},waitUntil(){}});
  handlers.notificationclick({notification:{close(){}},waitUntil(){}});
  assert.equal(shown,'New booking');
  assert.equal(target,'/portal/activity-logs');
  handlers.notificationclick({notification:{data,close(){}},waitUntil(){}});
  assert.equal(target,'/portal/reception-push/open/12');
});
test('alerts require opt-in, support denial, and can be disabled on this device',async()=>{
  const button={}, testButton={}, feedback={}, calls=[];
  const key=webpush.generateVAPIDKeys().publicKey;
  let message, testId;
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
    crypto:require('crypto').webcrypto,setTimeout,clearTimeout,
    navigator:{serviceWorker:{addEventListener:(_,fn)=>{message=fn;},register:async()=>registration,ready:Promise.resolve(registration)}},
    Notification:{requestPermission:async()=>permission},atob,
    fetch:async (url,options)=>{
      if(url.endsWith("/test")) testId=JSON.parse(options.body).testId;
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
  assert.match(testId,/^[a-f0-9]{32}$/);
  message({data:{type:'push-test',testId:'other',displayed:true}});
  assert.match(feedback.textContent,/Waiting/);
  message({data:{type:'push-test',testId,displayed:true}});
  assert.match(feedback.textContent,/reached this browser/);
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
test('opening alerts scopes reads to the recipient and resolves only the matching event',async()=>{
  stub('../middleware/checkAuthCookie',(req,res,next)=>next());
  const router=require('../routes/ReceptionPush');
  const {ReceptionAlert}=require('../models/ReceptionPush');
  const reads=[];
  ReceptionAlert.findOne=async({where})=>{
    assert.equal(where.userId,4);
    return where.id===9 ? null : {eventId:where.id===8 ? null : 'event-'+where.id};
  };
  ReceptionAlert.update=async(values,{where})=>reads.push(where);
  require('../models/ActivityLog').findAll=async({where})=>{
    if(where.request_id==='event-5') return [{resource:'hotelbooking',record_id:'73'}];
    assert.equal(where.request_id,'event-6');
    return [{resource:'Drink',record_id:'21'}];
  };
  stub('../models/HotelBooking',{findAll:async({where})=>{
    assert.deepEqual(where.id,[73]);
    return [{reference_id:'ABC&1'}];
  }});
  const open=id=>new Promise((resolve,reject)=>router.handle({
    method:'GET',url:'/open/'+id,user:{_id:4,roleName:'ceo'}
  },{set(){},sendStatus:resolve,redirect:resolve,render:(_,data)=>resolve(data.logs)},reject));
  assert.equal(await open(9),404);
  assert.equal(await open(5),'/portal/check-in?key=ABC%261');
  assert.deepEqual(await open(6),[{resource:'Drink',record_id:'21'}]);
  assert.deepEqual(await open(8),[]);
  assert.deepEqual(reads,[5,6,8].map(id=>({id,userId:4})));
});
test('bell previews match only the bookings for each event and omit internal event IDs',async()=>{
  const {ReceptionAlert}=require('../models/ReceptionPush');
  const router=require('../routes/ReceptionPush');
  ReceptionAlert.findAll=async()=>[{id:3,eventId:'a'},{id:2,eventId:'b'},{id:1,eventId:'c'}];
  ReceptionAlert.count=async()=>3;
  require('../models/ActivityLog').findAll=async({where})=>{
    assert.deepEqual(where,{request_id:['a','b','c'],resource:'hotelbooking'});
    return ['b','a','a'].map(request_id=>({request_id,resource:'hotelbooking',record_id:request_id==='b'?'42':'12'}));
  };
  const stays=[{id:12,guest_name:'Ada'},{id:42,guest_name:'Sam'}];
  stub('../models/HotelBooking',{findAll:async({where,attributes})=>{
    assert.deepEqual(where.id,[42,12]);
    assert.ok(!attributes.includes('guest_phone'));
    return stays;
  }});
  const result=await new Promise((resolve,reject)=>router.handle({
    method:'GET',url:'/inbox',user:{_id:4,roleName:'ceo'}
  },{set(){},json:resolve},reject));
  assert.deepEqual(result.items,[{id:3,stays:[stays[0]]},{id:2,stays:[stays[1]]},{id:1,stays:[]}]);
});

test('staff chat push reaches recipient devices only and does not expose message text',async t=>{
  const sent=[];
  const {ReceptionAlert}=require('../models/ReceptionPush');
  const {Op}=require('sequelize');
  t.mock.method(ReceptionAlert,'count',async({where})=>{
    assert.equal(where.userId,7);
    assert.equal(where[Op.or][0].threadId[Op.ne],null);
    assert.equal(where[Op.or][1].eventId[Op.like],'ops:all:%');
    assert.equal(where[Op.or].length,4);
    assert.equal(where[Op.or][2].eventId[Op.like],'ops:desk:%');
    assert.equal(where[Op.or][3].eventId[Op.like],'ops:reception:%');
    return 3;
  });
  t.mock.method(webpush,'sendNotification',async(sub,payload)=>sent.push([sub.endpoint,JSON.parse(payload)]));
  await push.notifyChat([{id:71,userId:7,body:'Private conversation'},{id:81,userId:8}],'Ada');
  assert.equal(sent.length,1);
  assert.equal(sent[0][0],subscription.endpoint+'7');
  assert.equal(sent[0][1].alertId,71);
  assert.equal(sent[0][1].unread,3);
  assert.doesNotMatch(sent[0][1].body,/Private conversation/);
});
test('staff bell and read actions exclude management activity even after a role change',async t=>{
  const router=require('../routes/ReceptionPush');
  const {ReceptionAlert}=require('../models/ReceptionPush');
  const {Op}=require('sequelize');
  let checks=0;
  const scope=({where})=>{
    assert.equal(where.userId,7);
    assert.equal(where[Op.or][0].threadId[Op.ne],null);
    assert.equal(where[Op.or][1].eventId[Op.like],'ops:all:%');
    assert.equal(where[Op.or].length,2);
    checks++;
  };
  t.mock.method(ReceptionAlert,'findAll',async opts=>{scope(opts);return [];});
  t.mock.method(ReceptionAlert,'count',async opts=>{scope(opts);return 0;});
  t.mock.method(ReceptionAlert,'update',async(_,opts)=>scope(opts));
  const request=(method,url)=>new Promise((resolve,reject)=>router.handle({method,url,user:{roleName:'Security',_id:7},body:{through:30},
    is:()=>true,get:()=>'same-origin'},{set(){},sendStatus:resolve,json:resolve},reject));
  assert.deepEqual(await request('GET','/inbox'),{items:[],unread:0});
  assert.deepEqual(await request('POST','/read'),{ok:true});
  assert.equal(checks,3);
});

test('a saved subscription with an old server key is replaced only on opt-in',async()=>{
  const button={}, feedback={}, calls=[];
  const publicKey=webpush.generateVAPIDKeys().publicKey;
  const old={
    options:{applicationServerKey:new Uint8Array(65).buffer},
    unsubscribe:async()=>calls.push('unsubscribe')
  };
  const pushManager={
    getSubscription:async()=>old,
    subscribe:async({applicationServerKey})=>{
      assert.equal(Buffer.from(applicationServerKey).toString('base64url'),publicKey);
      calls.push('subscribe');
      return subscription;
    }
  };
  await vm.runInNewContext(fs.readFileSync('views/js/reception-alerts.js','utf8'),{
    document:{getElementById:id=>id==='reception-alerts'?button:id==='reception-feedback'?feedback:null},
    window:{isSecureContext:true,Notification:{},PushManager:{}},
    navigator:{serviceWorker:{register:async()=>({pushManager}),ready:Promise.resolve()}},
    Notification:{permission:'granted',requestPermission:async()=>'granted'},atob,
    fetch:async url=>{
      calls.push(url);
      return {ok:true,json:async()=>({publicKey,enabled:true})};
    }
  });
  assert.equal(button.textContent,'Enable alerts');
  assert.deepEqual(calls,['/portal/reception-push']);
  await button.onclick();
  assert.deepEqual(calls.slice(1),['unsubscribe','subscribe','/portal/reception-push/enable']);
  assert.equal(button.textContent,'Disable alerts');
});

test('Samsung Internet subscribes directly on tap and sends browser keys even when JSON omits them',async()=>{
  const button={}, feedback={};
  const publicKey=webpush.generateVAPIDKeys().publicKey;
  let subscribed=false, saved;
  const pushManager={
    getSubscription:async()=>null,
    subscribe:async()=>{
      subscribed=true;
      return {endpoint:subscription.endpoint,toJSON:()=>({endpoint:subscription.endpoint}),
        getKey:name=>Buffer.from(subscription.keys[name],'base64url')};
    }
  };
  await vm.runInNewContext(fs.readFileSync('views/js/reception-alerts.js','utf8'),{
    document:{getElementById:id=>id==='reception-alerts'?button:id==='reception-feedback'?feedback:null},
    window:{isSecureContext:true,Notification:{},PushManager:{}},
    navigator:{userAgent:'SamsungBrowser/29.0',serviceWorker:{register:async()=>({pushManager}),ready:Promise.resolve()}},
    Notification:{permission:'default'},atob,btoa,URL,
    fetch:async(url,options)=>{
      if(options.body) {
        saved=JSON.parse(options.body);
        return {ok:false,status:400};
      }
      return {ok:true,json:async()=>({publicKey})};
    }
  });
  const click=button.onclick();
  assert.equal(subscribed,true);
  await click;
  assert.deepEqual(saved,subscription);
  assert.match(feedback.textContent,/fcm.googleapis.com \(HTTP 400\)/);
  assert.ok(!feedback.textContent.includes('/fcm/send'));
  assert.equal(button.disabled,false);
});

test('the worker reports whether the browser accepted the test display request',async()=>{
  for (const displayed of [true,false]) {
    const handlers={}, work=[], reports=[];
    const testId='a'.repeat(32);
    vm.runInNewContext(fs.readFileSync('views/sw.js','utf8'),{
      self:{addEventListener:(name,fn)=>{handlers[name]=fn;},
        clients:{matchAll:async()=>[{postMessage:data=>reports.push({...data})}]},
        registration:{showNotification:async()=>{if(!displayed) throw Error('blocked');}}}
    });
    handlers.push({data:{json:()=>({testId})},waitUntil:p=>work.push(p)});
    await Promise.allSettled(work);
    assert.deepEqual(reports,[{type:'push-test',testId,displayed}]);
  }
});

test('room details stay in the inbox and the push opens the recipient’s reminder',async t=>{
  const sent=[];
  t.mock.method(webpush,'sendNotification',async(sub,payload)=>sent.push(JSON.parse(payload)));
  await push.notifyReminder([{userId:7,id:412}],[{_id:7,role_id:7}],{
    eventId:'ops:desk:2026-12-27:balance',title:'Outstanding part payments',body:'Rooms: 104, 105'
  });
  assert.equal(sent.length,1);
  assert.equal(sent[0].alertId,412);
  assert.doesNotMatch(JSON.stringify(sent),/104|105/);
});

test('a receptionist can open a balance reminder without looking up activity logs',async t=>{
  const router=require('../routes/ReceptionPush');
  const {ReceptionAlert}=require('../models/ReceptionPush');
  const {Op}=require('sequelize');
  t.mock.method(ReceptionAlert,'findOne',async({where})=>{
    assert.equal(where.userId,7);
    assert.equal(where[Op.or][2].eventId[Op.like],'ops:desk:%');
    return {eventId:'ops:desk:2026-12-27:balance',read:true};
  });
  const view=await new Promise((resolve,reject)=>router.handle({
    method:'GET',url:'/open/412',user:{_id:7,roleName:'hotel receptionist'}
  },{set(){},render:(path,data)=>resolve(data)},reject));
  assert.equal(view.action,'part-payments');
  assert.equal(view.reminder,true);
});
