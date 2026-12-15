'use strict';
const webpush = require('web-push');
const {createHash, ECDH} = require('crypto');
const {PushKey, PushDevice, ReceptionAlert} = require('../models/ReceptionPush');
const User = require('../models/User');
const role = require('../utils/userRole');
const authorized = user => user && user.status && ['ceo','hotelmanager'].includes(role(user));
const deviceId = endpoint => createHash('sha256').update(endpoint).digest('hex');

let keys;
async function credentials() {
  if (!keys) {
    const [row] = await PushKey.findOrCreate({
      where: {id: 1}, defaults: webpush.generateVAPIDKeys(), hooks: false
    });
    keys = {publicKey: row.publicKey, privateKey: row.privateKey};
  }
  return keys;
}

function subscription(input) {
  try {
    const {endpoint, keys: {auth,p256dh}} = input;
    const url = new URL(endpoint);
    const host = url.hostname;
    if (url.protocol !== 'https:' || url.port || url.username || url.password ||
        !(host === 'fcm.googleapis.com' || host === 'updates.push.services.mozilla.com' ||
          host === 'web.push.apple.com' || host.endsWith('.notify.windows.com'))) return null;
    if (typeof endpoint !== 'string' || endpoint.length > 4096 ||
        typeof auth !== 'string' || typeof p256dh !== 'string' ||
        Buffer.from(auth,'base64url').length !== 16 || Buffer.from(p256dh,'base64url').length !== 65) return null;
    ECDH.convertKey(Buffer.from(p256dh,'base64url'),'prime256v1');
    return {endpoint, keys:{auth,p256dh}};
  } catch { return null; }
}

function activity(req, failed) {
  if (req.user?.roleName !== 'hotel receptionist') return;
  const changes = req.receptionChanges || [];
  const booking = changes.some(c => c.resource === 'hotelbooking' && c.action === 'create');
  const visit = req.method === 'GET' && req.headers?.['sec-fetch-mode'] === 'navigate';
  if (!changes.length && !visit && !['POST','PUT','PATCH','DELETE'].includes(req.method)) return;
  const first = changes[0];
  const action = booking ? 'created a booking' : failed ? 'had an unsuccessful action' :
    first ? ({create:'created',update:'updated',delete:'deleted'}[first.action.split('_')[0]] || 'changed') +
      ' ' + (first.resource === 'hotelbooking' ? 'a booking' : first.resource.replace(/_/g,' ')) :
    visit ? 'viewed a portal page' : 'submitted a portal request';
  return {title: booking ? 'New booking' : 'Reception activity',
    body: String(req.user.name || 'Reception').slice(0,60) + ' ' + action + '.',
    tag: req.auditId};
}

async function send(subscription, message, TTL) {
  const vapidDetails = {subject:'https://vistavillaapartments.org', ...await credentials()};
  return webpush.sendNotification(subscription, JSON.stringify(message), {vapidDetails,TTL,timeout:10000});
}

async function testDevice(where) {
  const device = await PushDevice.findOne({where});
  if (!device) return {enabled:false};
  try {
    await send(device.subscription, {
      title:'Vistavilla test notification',
      body:'Reception alerts are working on this device.'
    }, 60);
    return {enabled:true, accepted:true};
  } catch (error) {
    if (![404,410].includes(error.statusCode)) return {enabled:true, accepted:false};
    await PushDevice.destroy({where,hooks:false});
    return {enabled:false};
  }
}

async function deliver(message) {
  const users = await User.findAll({where:{status:true,role_id:[1,4]},attributes:['_id','role_id','status']});
  const allowed = new Set(users.filter(authorized).map(user=>user._id));
  if (allowed.size) {
    await ReceptionAlert.bulkCreate([...allowed].map(userId=>({
      userId, title:message.title, body:message.body
    })), {hooks:false});
  }
  const devices = await PushDevice.findAll();
  const counts = new Map();
  await Promise.all(devices.map(async device => {
    const remove = () => PushDevice.destroy({where:{id:device.id,userId:device.userId},hooks:false});
    if (!allowed.has(device.userId)) return remove();
    try {
      if (!counts.has(device.userId)) {
        counts.set(device.userId, ReceptionAlert.count({where:{userId:device.userId,read:false}}));
      }
      await send(device.subscription,{...message,unread:await counts.get(device.userId)},3600);
    } catch (error) {
      if ([404,410].includes(error.statusCode)) return remove();
      console.warn('Reception notification delivery failed', error.statusCode || 'network error');
    }
  }));
}
module.exports = {authorized,deviceId,credentials,subscription,activity,deliver,testDevice};
