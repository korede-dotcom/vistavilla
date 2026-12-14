'use strict';
const {Op} = require('sequelize');
const {lagosDay} = require('./stayWindow');
function barDay(day = lagosDay(new Date())) {
  const start = new Date(day + 'T00:00:00+01:00');
  if (typeof day !== 'string' || !Number.isFinite(+start) || lagosDay(start) !== day)
    throw Error('Select a valid date.');
  const end = new Date(+start + 86400000);
  return {day, end, where:{createdAt:{[Op.gte]:start,[Op.lt]:end}}};
}
module.exports = barDay;
