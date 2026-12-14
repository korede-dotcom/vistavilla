'use strict';
const db = require('../config/connectDB');
const Booking = require('../models/HotelBooking');
const Rooms = require('../models/RoomNumbers');
const Category = require('../models/Room');
const Part = require('../models/PartPayment');
const Revision = require('../models/BookingRevision');
const stay = require('../utils/stayWindow');
const { retained, overlap } = require('../utils/transferAvailability');
const { financialSnapshot, initial } = require('../utils/bookingEdit');

function earliest(booking, now = new Date()) {
  if (!booking || booking.booked_from !== 'reception' || booking.checked_in ||
      booking.checked_out || !stay.statuses.includes(booking.status)) {
    throw Error('Only active reception bookings awaiting check-in can be moved.');
  }
  const original = stay.lagosDay(new Date(booking.start));
  const today = stay.lagosDay(now);
  return original > today ? addDays(original, 1) : today;
}

function addDays(day, count) {
  const date = new Date(day + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== day ||
      !Number.isInteger(count) || count < 1) throw Error('Invalid date or stay length.');
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0,10);
}

function snapshot(booking) {
  return { ...financialSnapshot(booking), room_id: booking.room_id,
    room_number: booking.room_number, category_name: booking.category_name };
}

async function reschedule(reference, input, staff, preview) {
  return db.transaction(async transaction => {
    const options = preview ? {transaction} : {transaction, lock: transaction.LOCK.UPDATE};
    const booking = await Booking.findOne({where:{reference_id:reference}, ...options});
    const min = earliest(booking);
    if (initial(booking).expected_version !== input.expected_version)
      throw Error('Booking changed. Reload before continuing.');
    if (typeof input.start !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input.start) || input.start < min)
      throw Error('Choose a new arrival on or after ' + min + '.');
    const sameDay = input.start === stay.lagosDay(new Date(booking.start));
    const window = stay.windowFor(input.start, addDays(input.start, Number(booking.night)));
    if (!preview && !/^[1-9]\d*$/.test(String(input.room_id))) throw Error('Choose an available room.');
    // Lock the destination before reading conflicts, just like a new reservation.
    const rooms = await Rooms.findAll({...options, where:preview ? {} : {_id:Number(input.room_id)},
      order:[['room_number','ASC']]});
    const occupied = await Booking.findAll({where:overlap(booking,window),transaction,
      attributes:['room_id','category_id','room_number','start','end']});
    const categories = await Category.findAll({where:{branch_id:booking.branch_id},attributes:['_id','category_name'],transaction});
    const names = new Map(categories.map(c => [c._id,c.category_name]));
    const available = rooms.filter(room => names.has(room.category_id) && !retained(room,window) &&
      !occupied.some(row => (row.room_id == null ?
        row.category_id === room.category_id && row.room_number === room.room_number :
        row.room_id === room._id) && stay.overlapsDates(row,window)));
    if (preview) return {end:window.endDay, sameDay, rooms:available.map(room => ({
      id:room._id, name:room.room_name, number:room.room_number, category:names.get(room.category_id),
      current:booking.room_id == null ? booking.room_number === room.room_number : booking.room_id === room._id
    }))};
    const room = available[0];
    if (!room) throw Error('Room unavailable. Check availability again.');
    const details = {room_number:room.room_number, room_name:room.room_name, category_name:names.get(room.category_id)};
    const before = snapshot(booking);
    await booking.update({...details, room_id:room._id, category_id:room.category_id,
      start:window.start, end:window.end}, {transaction, postponedFrom:before});
    await Part.update({...details,start_date:window.start,end_date:window.end},
      {where:{reference_id:reference},transaction});
    await Revision.create({booking_id:booking.id,reference_id:reference,edited_by:staff.name,
      editor_id:String(staff._id),reason:sameDay ? 'Later arrival today at no charge' : 'Check-in postponed at no charge',before,after:snapshot(booking),
      amount_paid_now:0,guest_fields_changed:[]},{transaction});
    return {end:window.endDay};
  });
}
module.exports = {reschedule, minimum:earliest};
