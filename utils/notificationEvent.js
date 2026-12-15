'use strict';

const {statuses} = require('./stayWindow');

// Only business changes qualify. A request can write several supporting rows.
function notificationEvent(req, failed) {
  if (failed) return;
  const changes = req.receptionChanges || [];
  const actor = String(req.user?.name || 'Staff').slice(0,60);
  const message = (title,action) => ({title,body:actor+' '+action+'.',tag:req.auditId});
  const has = (resource,action) => changes.some(c=>c.resource===resource && c.action===action);
  const booking = changes.find(c=>c.resource==='hotelbooking' && (
    (c.action==='create' && statuses.includes(c.status)) ||
    (c.action==='update' && c.status==='success' && ['initiated','pending','failed'].includes(c.previousStatus)
      && req.auditPath?.replace(/\/$/,'')==='/payments/paystack/webhook')
  ));
  if (booking) {
    if (booking.source==='web-online') {
      return {title:'Online booking',body:'A new online booking was confirmed.',tag:req.auditId};
    }
    if (!req.user) return {title:'New booking',body:'A new booking was confirmed.',tag:req.auditId};
    return message('New booking','created a booking');
  }
  if (!req.user) return;
  if (has('roomtransfer','create')) {
    return req.auditPath?.replace(/\/$/,'')==='/portal/exchange-rooms'
      ? message('Room exchange','exchanged rooms')
      : message('Room transfer','transferred a booking');
  }
  if (has('stay_extension','create')) return message('Stay extended','extended a stay');
  if (changes.some(c=>c.resource==='hotelbooking' && c.postponed)) return message('Check-in changed','changed the check-in date');
  if (has('booking_revision','create')) return message('Booking edited','edited a booking');
  const fee = changes.find(c=>c.resource==='hotelbooking' && c.action==='update' &&
    c.fields?.some(field=>field.startsWith('caution_fee_')));
  if (fee) {
    const verb = {paid:'collected',hold:'held',refunded:'refunded'}[fee.feeStatus] || 'updated';
    return message('Caution fee',verb+' a caution fee');
  }
  if (changes.some(c=>c.resource==='hotel_setting' && c.fields.includes('caution_fee_default'))) {
    return message('Caution fee settings','changed the suggested caution fee');
  }
  if (has('DrinkLog','create')) return message('Bar sale','recorded a bar sale');
  if (changes.some(c=>c.resource==='Drink' && c.stockAdded)) return message('Bar stock','added bar stock');
  for (const change of changes) {
    const verb = {create:'added',update:'updated',delete:'deleted'}[change.action];
    if (!verb) continue;
    if (change.resource==='expense') return message('Expense',verb+' an expense');
    if (change.resource==='damage') return message('Damages',verb+' a damage report');
    if (change.resource==='pricingconfig') return message('Price settings',verb+' a pricing rule');
  }
  const retention=changes.find(c=>c.resource==='roomnumber' && c.action==='update' && c.fields.includes('is_retained'));
  if (retention) return retention.detail?.is_retained ? message('Room retained','retained a room') : message('Room released','released a retained room');
  if (has('roomcategory','update')) return message('Room category','edited a room category');
  if (changes.some(c=>c.resource==='images' && c.imageType==='hotelroom')) {
    return message('Room photos','updated room photos');
  }
  if (changes.some(c=>c.resource==='roomnumber' && c.action==='update' &&
    c.fields?.some(field=>!['status','updatedAt','updated_at'].includes(field)))) {
    return message('Room edited','updated a room');
  }
}
const {details}=require('./alertDetails');
module.exports = (req,failed)=>{
  const event=notificationEvent(req,failed);
  if (!event) return;
  const summary=details(req.receptionChanges);
  if (summary) event.body+='\n'+summary;
  return event;
};
