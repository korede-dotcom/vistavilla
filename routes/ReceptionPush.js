'use strict';
const router = require('express').Router();
const handle = require('express-async-handler');
const push = require('../services/receptionPush');
const {Op} = require('sequelize');
const {PushDevice, ReceptionAlert} = require('../models/ReceptionPush');

router.use(require('../middleware/checkAuthCookie'), (req,res,next) => {
  res.set('Cache-Control','no-store');
  if (!['ceo','hotelmanager'].includes(req.user.roleName)) return res.sendStatus(403);
  if (req.method !== 'GET' && (!req.is('application/json') ||
      req.get('Sec-Fetch-Site') === 'cross-site')) return res.sendStatus(403);
  next();
});
router.get('/', handle(async (req,res) => {
  res.json({publicKey:(await push.credentials()).publicKey});
}));
router.get('/inbox', handle(async (req,res) => {
  const where = {userId:req.user._id};
  const items = await ReceptionAlert.findAll({where, order:[['id','DESC']], limit:30,
    attributes:['id','title','body','createdAt','read']});
  const unread = await ReceptionAlert.count({where:{...where,read:false}});
  res.json({items,unread});
}));
router.get('/open/:id', handle(async (req,res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.sendStatus(404);
  const where = {id,userId:req.user._id};
  const alert = await ReceptionAlert.findOne({where});
  if (!alert) return res.sendStatus(404);

  // Older alerts have no reliable association. Never guess from title or time.
  const logs = alert.eventId ? await require('../models/ActivityLog').findAll({
    where:{request_id:alert.eventId,resource:{[Op.ne]:'HTTP'}},
    order:[['id','ASC']]
  }) : [];
  const ids = [...new Set(logs.filter(log=>log.resource==='hotelbooking')
    .map(log=>Number(log.record_id)).filter(n=>Number.isSafeInteger(n) && n>0))];
  const bookings = ids.length ? await require('../models/HotelBooking').findAll({
    where:{id:ids},attributes:['reference_id','room_number']
  }) : [];
  if (!alert.read) await ReceptionAlert.update({read:true},{where,hooks:false});
  const bookingUrl = booking => '/portal/check-in?key=' + encodeURIComponent(booking.reference_id);
  if (ids.length===1 && bookings[0]?.reference_id) return res.redirect(bookingUrl(bookings[0]));
  const {name,email,roleName} = req.user;
  res.render(require('path').join(__dirname,'../views/portal/notification-detail.ejs'),
    {name,email,roleName,alert,logs,bookings,bookingUrl});
}));
router.post('/read', handle(async (req,res) => {
  const through = req.body?.through;
  if (!Number.isSafeInteger(through) || through < 1) return res.sendStatus(400);
  await ReceptionAlert.update({read:true}, {where:{
    userId:req.user._id,read:false,id:{[Op.lte]:through}
  },hooks:false});
  res.json({ok:true});
}));
router.post('/:action', handle(async (req,res) => {
  const subscription = push.subscription(req.body);
  if (!subscription) return res.sendStatus(400);
  const where = {id:push.deviceId(subscription.endpoint), userId:req.user._id};
  switch (req.params.action) {
    case 'test':
      if (req.user.roleName !== 'ceo') return res.sendStatus(403);
      return res.json(await push.testDevice(where));
    case 'enable':
      await PushDevice.upsert({...where,subscription},{hooks:false});
      break;
    case 'disable':
      await PushDevice.destroy({where,hooks:false});
      break;
    case 'status': break;
    default: return res.sendStatus(404);
  }
  res.json({enabled:Boolean(await PushDevice.findOne({where,attributes:['id']}))});
}));
module.exports = router;
