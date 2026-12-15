'use strict';
const router = require('express').Router();
const handler = require('express-async-handler');
const crypto = require('crypto');
const auth = require('../middleware/checkAuthCookie');
const Drink = require('../models/Drinks');
const Log = require('../models/DrinksLog');
const bar = require('../services/bar');
const barDay = require('../utils/barDay');
const token = req => crypto.createHmac('sha256',process.env.JWT_SECRET).update('bar:'+req.cookies.jwtToken).digest('hex');
function access(req,res,next) {
  res.set('Cache-Control','no-store');
  if (!['bar manager','hotelmanager','ceo'].includes(req.user.roleName))
    return res.status(403).json({status:false,message:'Bar staff access required.'});
  if (req.path.endsWith('-drinks') && !bar.managesStock(req.user))
    return res.status(403).json({status:false,message:'Only managers and the CEO can manage drinks and stock.'});
  if (req.method === 'POST' && req.body?.csrf !== token(req))
    return res.status(403).json({status:false,message:'Reload the bar and try again.'});
  next();
}
router.get(['/bar','/bar-records','/bar-buy-records','/bar-all-drinks','/bar-create-drinks'],auth,access,handler(async(req,res)=>{
  const today = barDay();
  const tab = req.path.endsWith('records') ? 'history' : req.path.endsWith('drinks') ? 'stock' : 'sale';
  let first=today,last=today;
  if (tab==='history') {
    try {
      first=barDay(req.query.start || today.day);
      last=barDay(req.query.end || first.day);
      if (first.day>last.day || last.day>today.day) throw Error('Choose a valid date range ending today or earlier.');
    } catch(error) {return res.status(400).send(error.message);}
  }
  const {Op}=require('sequelize');
  const where={voidedAt:null,createdAt:{...first.where.createdAt,[Op.lt]:last.end}};
  const [drinks,logs]=await Promise.all([
    Drink.findAll({order:[['name','ASC']]}),
    Log.findAll({where,order:[['createdAt','DESC'],['id','DESC']]})
  ]);
  const units=logs.reduce((sum,row)=>sum+row.quantity,0);
  const revenue=logs.reduce((sum,row)=>sum+Math.round(row.amount*100),0)/100;
  res.render(require('path').join(__dirname,'../views/portal/bar.ejs'),{
    name:req.user.name,email:req.user.email,roleName:req.user.roleName,csrf:token(req),
    canManage:bar.managesStock(req.user),timeToRemove:row=>bar.timeToRemove(row,req.user),
    tab,midnight:today.end.getTime(),today:today.day,start:first.day,end:last.day,drinks,remaining:bar.remaining,logs,units,revenue
  });
}));
router.post(['/bar-buy','/bar-remove-sale','/bar-create-drinks','/bar-edit-drinks'],auth,access,handler(async(req,res)=>{
  try {
    if (req.path==='/bar-buy') await bar.sell(req.body,req.user);
    else if(req.path==='/bar-remove-sale') await bar.removeSale(req.body.id,req.user);
    else await bar.inventory(req.body,req.path==='/bar-edit-drinks');
    res.status(201).json({status:true});
  } catch(error) {
    if (error.name==='SequelizeUniqueConstraintError') return res.status(409).json({status:false,message:'Drink already exists.'});
    if (error.name!=='Error') throw error;
    res.status(400).json({status:false,message:error.message});
  }
}));
module.exports=router;
