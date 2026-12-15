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

const activity = require('../utils/notificationEvent');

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
      body:'Activity alerts are working on this device.'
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
  const alertIds = new Map();
  if (allowed.size) {
    const alerts = await ReceptionAlert.bulkCreate([...allowed].map(userId=>({
      userId, eventId:message.tag, title:message.title, body:message.body
    })), {hooks:false,returning:true});
    for (const alert of alerts) alertIds.set(alert.userId,alert.id);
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
      await send(device.subscription,{...message,alertId:alertIds.get(device.userId),unread:await counts.get(device.userId)},3600);
    } catch (error) {
      if ([404,410].includes(error.statusCode)) return remove();
      console.warn('Reception notification delivery failed', error.statusCode || 'network error');
    }
  }));
}
module.exports = {authorized,deviceId,credentials,subscription,activity,deliver,testDevice};
