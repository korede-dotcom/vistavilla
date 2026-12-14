'use strict';
const db = require('../config/connectDB');
const Drink = require('../models/Drinks');
const Log = require('../models/DrinksLog');
const barDay = require('../utils/barDay');

// Legacy rows may have zero leftInStock before the first sale, or only the
// last sale deducted. Both counters were reset together on a stock count.
const remaining = drink => Math.max(0, drink.totalStock - drink.totalSales);
function integer(value, min = 0) {
  if (!['number','string'].includes(typeof value) || !/^\d+$/.test(value) ||
      Number(value) < min || Number(value) > 2147483647) throw Error('Enter a valid whole number.');
  return Number(value);
}
function price(value) {
  if (!['number','string'].includes(typeof value) || !/^\d{1,8}(\.\d{1,2})?$/.test(value) || Number(value)<=0)
    throw Error('Enter a positive price in naira.');
  return Number(value);
}
function label(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 100) throw Error('Enter a name up to 100 characters.');
  return value.trim();
}
async function locked(id, version, transaction) {
  const drink = await Drink.findByPk(integer(id,1),{transaction,lock:transaction.LOCK.UPDATE});
  if (!drink || drink.updatedAt.toISOString() !== version)
    throw Error('Stock or price changed. Refresh the bar and review the order.');
  return drink;
}
async function sell(input, staff) {
  if (!Array.isArray(input.cart) || !input.cart.length) throw Error('Add drinks to the order.');
  const customer = label(input.customerName || 'Walk-in');
  const cart = input.cart.map(item => ({id:integer(item.id,1),quantity:integer(item.quantity,1),version:item.version}))
    .sort((a,b)=>a.id-b.id);
  if (new Set(cart.map(item=>item.id)).size !== cart.length) throw Error('Duplicate drink in order.');
  return db.transaction(async transaction=>{
    for (const item of cart) {
      item.drink = await locked(item.id,item.version,transaction);
      if (item.quantity > remaining(item.drink)) throw Error('Insufficient stock for ' + item.drink.name);
    }
    const createdAt = new Date();
    if (input.day !== barDay().day) throw Error('A new bar day has started. Refresh to continue.');
    for (const {drink,quantity} of cart) {
      const left = remaining(drink) - quantity;
      const amount = Math.round(Number(drink.price)*100)*quantity;
      if (!Number.isSafeInteger(amount) || amount <= 0) throw Error('Check the price and quantity.');
      await drink.update({leftInStock:left,totalSales:drink.totalSales+quantity},{transaction});
      await Log.create({createdAt,name:customer,staff_name:staff.name,drink_name:drink.name,
        quantity,amount:amount/100,stockAfterTransaction:left},{transaction});
    }
  });
}
async function inventory(input, edit) {
  const name = label(input.name).toLowerCase();
  const count = integer(input.totalStock);
  const data = {name,price:price(input.price),leftInStock:count};
  return db.transaction(async transaction=>{
    if (!edit) return Drink.create({...data,totalStock:count,totalSales:0},{transaction});
    const drink = await locked(input.id,input.version,transaction);
    return drink.update({...data,totalStock:integer(count+drink.totalSales)},{transaction});
  });
}
module.exports = {remaining,sell,inventory};
