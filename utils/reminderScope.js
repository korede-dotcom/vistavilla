'use strict';
const {Op}=require('sequelize');
const role=require('./userRole');
function audience(user) {
  if (['ceo','hotelmanager'].includes(role(user))) return 'management';
  return role(user)==='hotel receptionist' ? 'desk' : 'all';
}
function scope(group) {
  if (group==='management') return {};
  const allowed=[{threadId:{[Op.ne]:null}},{eventId:{[Op.like]:'ops:all:%'}}];
  if (group==='desk') allowed.push({eventId:{[Op.like]:'ops:desk:%'}},{eventId:{[Op.like]:'ops:reception:%'}});
  return {[Op.or]:allowed};
}
module.exports={audience,scope};
