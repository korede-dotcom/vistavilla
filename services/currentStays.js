'use strict';
const {Op} = require('sequelize');
const Booking = require('../models/HotelBooking');
const {checkoutAt, lagosDay, statuses} = require('../utils/stayWindow');

// A hotel day changes at 11:59 Lagos, even when stored dates say noon.
function currentWhere(now) {
  const midnight = new Date(lagosDay(now) + 'T00:00:00+01:00');
  const tomorrow = new Date(midnight.getTime() + 86400000);
  const boundary = now >= checkoutAt(now) ? tomorrow : midnight;
  return {
    checked_out: false, status: {[Op.in]: statuses},
    [Op.or]: [
      {start: {[Op.lt]: boundary}},
      {checked_in: true, start: {[Op.lt]: tomorrow}}
    ],
    end: {[Op.gt]: new Date(boundary.getTime() - 1)}
  };
}

function roomKey(booking) {
  return booking.room_id == null ? {room_number: booking.room_number} : {_id: booking.room_id};
}

async function roomCards(category_id, now = new Date()) {
  const Rooms = require('../models/RoomNumbers');
  const [rooms, stays] = await Promise.all([
    Rooms.findAll({where: {category_id}, raw: true}),
    Booking.findAll({where: currentWhere(now), attributes: ['room_id','room_number'], raw: true})
  ]);
  const ids = new Set(stays.filter(b => b.room_id != null).map(b => String(b.room_id)));
  const numbers = new Set(stays.filter(b => b.room_id == null).map(b => b.room_number));
  return rooms.map(room => ({
    ...room, status: ids.has(String(room._id)) || numbers.has(room.room_number)
  })).sort((a,b) => Number(a.status) - Number(b.status));
}
module.exports = {currentWhere, roomKey, roomCards};
