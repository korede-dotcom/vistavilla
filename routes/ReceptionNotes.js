'use strict';
const router = require('express').Router();
const handler = require('express-async-handler');
const crypto = require('crypto');
const auth = require('../middleware/checkAuthCookie');
const Note = require('../models/ReceptionNote');
const {lagosDay} = require('../utils/stayWindow');
const path = '/portal/reception-notes';
const token = req => crypto.createHmac('sha256',process.env.JWT_SECRET)
  .update('reception-notes:'+req.cookies.jwtToken).digest('hex');

function validDate(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(day) || day < '0001-01-01') return false;
  const parsed = new Date(day+'T00:00:00Z');
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0,10) === day;
}

router.use(auth,(req,res,next)=>{
  res.set('Cache-Control','no-store');
  if (req.user.roleName !== 'hotel receptionist') return res.status(403).send('Receptionist access required.');
  next();
});

router.get('/',handler(async(req,res)=>{
  const date = req.query.date || '';
  if (date && !validDate(date)) return res.status(400).send('Choose a valid date.');
  const page = Number(req.query.page || 1);
  if (!Number.isSafeInteger(page) || page<1 || page>1000000) return res.status(400).send('Invalid page.');
  const limit = 25;
  const rows = await Note.findAll({where:date ? {note_date:date} : {},
    order:[['note_date','DESC'],['id','DESC']],limit:limit+1,offset:(page-1)*limit});
  const {name,email,roleName} = req.user;
  res.render(require('path').join(__dirname,'../views/portal/reception-notes.ejs'),{
    name,email,roleName,csrf:token(req),today:lagosDay(new Date()),date,page,
    notes:rows.slice(0,limit),more:rows.length>limit,saved:req.query.saved==='1'
  });
}));

router.post('/',handler(async(req,res)=>{
  const {csrf,date,body} = req.body || {};
  if (csrf !== token(req)) return res.status(403).send('Reload Reception Notes and try again.');
  if (!validDate(date)) return res.status(400).send('Choose a valid note date.');
  if (typeof body !== 'string' || !body.trim() || body.length>2000)
    return res.status(400).send('Enter a note of up to 2,000 characters.');
  await Note.create({note_date:date,body:body.trim(),author_id:String(req.user._id),author_name:req.user.name});
  res.redirect(path+'?saved=1&date='+date);
}));
module.exports = router;
