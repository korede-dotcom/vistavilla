'use strict';
const {lagosDay} = require('./stayWindow');

// Only operational fields are eligible for the device notification.
const fields = ['room_number','room_name','night','amount','start','end','caution_fee_amount',
  'caution_fee_default','added_nights','additional_amount','old_room_number','new_room_number',
  'is_retained','retained_from','retained_to','damage_date','action_type','expense_date',
  'start_date','end_date','special_price','category_name','quantity','totalStock'];
function snapshot(row={}) {
  const result={};
  for (const key of fields) {
    const value=row[key];
    if (value instanceof Date && Number.isFinite(+value)) result[key]=value.toISOString();
    else if (typeof value==='string') result[key]=value.replace(/[\r\n\t]/g,' ').slice(0,60);
    else if (typeof value==='boolean' || Number.isFinite(value)) result[key]=value;
  }
  return result;
}
const join = (...items)=>items.filter(Boolean).join(' · ');
const money = (value,unit=100)=>value!=null && Number.isFinite(Number(value))
  ? '₦'+(value/unit).toLocaleString('en-NG',{maximumFractionDigits:2}) : '';
const nights = n=>n!=null ? n+' night'+(Number(n)===1?'':'s') : '';
const room = d=>join(d.room_number && 'Room '+d.room_number,d.room_name);
function date(value) {
  if (!value || !Number.isFinite(+new Date(value))) return '';
  return new Date(value).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'Africa/Lagos'});
}
const range = (a,b)=>[date(a),date(b)].filter(Boolean).join(' – ');
function stay(d) {
  return join(room(d),d.amount!=null && 'Total '+money(d.amount),nights(d.night),range(d.start,d.end));
}
function details(changes) {
  const find = name=>changes.find(c=>c.resource===name);
  const data = name=>find(name)?.detail;
  const booking = data('hotelbooking');
  const extension = data('stay_extension');
  const transfer = data('roomtransfer');
  if (booking || extension || transfer) {
    const lines=[];
    if (extension) lines.push(join(extension.added_nights && '+'+nights(extension.added_nights),money(extension.additional_amount)));
    const old = find('hotelbooking')?.before;
    if (!extension && old?.start && booking?.start && (date(old.start)!==date(booking.start) || date(old.end)!==date(booking.end))) {
      lines.push('Previous dates '+range(old.start,old.end));
    }
    if (transfer?.old_room_number) lines.push('From Room '+transfer.old_room_number+' → Room '+transfer.new_room_number);
    if (booking?.caution_fee_amount && (find('hotelbooking').action==='create' ||
        find('hotelbooking').fields?.some(f=>f.startsWith('caution_fee_')))) {
      lines.push('Caution fee '+money(booking.caution_fee_amount));
    }
    const stays = changes.filter(c=>c.resource==='hotelbooking' && c.detail).map(c=>stay(c.detail));
    return [...lines,...new Set(stays)].filter(Boolean).slice(0,4).join('\n');
  }
  const damage=data('damage');
  if (damage) return join(room(damage),damage.action_type,money(damage.amount),date(damage.damage_date));
  const expense=data('expense');
  if (expense) return join(money(expense.amount),date(expense.expense_date));
  const rule=data('pricingconfig');
  if (rule) return join(rule.category_name,rule.special_price!=null && money(rule.special_price,1)+'/night',range(rule.start_date,rule.end_date));
  const sales=changes.filter(c=>c.resource==='DrinkLog' && c.detail);
  if (sales.length) return join(sales.reduce((sum,c)=>sum+Number(c.detail.quantity||0),0)+' sold',
    money(sales.reduce((sum,c)=>sum+Number(c.detail.amount||0),0),1));
  const stock=changes.find(c=>c.stockAdded);
  if (stock?.detail) return '+'+(stock.detail.totalStock-Number(stock.before?.totalStock||0))+' units';
  const setting=data('hotel_setting');
  if (setting) return money(setting.caution_fee_default);
  const change=find('roomnumber');
  if (change?.detail) {
    const d=change.detail;
    if (!change.fields?.includes('is_retained')) return room(d);
    const {retained_from:a,retained_to:b}=d.is_retained ? d : change.before || {};
    const duration=date(a)&&date(b) ? (Date.parse(lagosDay(new Date(b)))-Date.parse(lagosDay(new Date(a))))/86400000 : 0;
    return join(room(d),duration>0 && nights(duration),range(a,b));
  }
  return data('roomcategory')?.category_name;
}
module.exports={fields,snapshot,stay,details};
