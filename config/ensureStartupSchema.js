'use strict';

// Add only the fields introduced by room-transfer payments. Existing columns
// and records are left intact; running this on every restart is safe.
async function ensureStartupSchema(db, models) {
  if (!models) models = {
    ...require('../models/ReceptionPush'),
    BalanceClearance: require('../models/BalanceClearance'),
    PartPayment: require('../models/PartPayment'),
    RoomTransfer: require('../models/RoomTransfer'),
    DrinkLog: require('../models/DrinksLog'),
    Booking: require('../models/HotelBooking'),
    ActivityLog: require('../models/ActivityLog'),
    ReceptionNote: require('../models/ReceptionNote'),
    HotelSettings: require('../models/HotelSettings'),
    StayExtension: require('../models/StayExtension'),
    BookingRevision: require('../models/BookingRevision')
  };
  const additions = [
    [models.PartPayment, ['is_room_transfer', 'previous_room_number']],
    [models.RoomTransfer, ['old_total', 'new_total', 'price_adjustment', 'amount_paid_now', 'balance_after']]
  ];
  if (models.DrinkLog) additions.push([models.DrinkLog,['drinkId','sellerId','voidedAt','voidedBy']]);
  if (models.Booking) additions.push([models.Booking, ['is_backdated','backdated_reason','discount_scope','discount_type','discount_value','price_subtotal','discount_total','extra_guest_charge','caution_fee_amount','caution_fee_status','caution_fee_collected_at','caution_fee_collected_by','caution_fee_refunded_at','caution_fee_refunded_by','caution_fee_held_at','caution_fee_held_by']]);
  if (models.ReceptionNote) additions.push([models.ReceptionNote, ['treated_at','treated_by_id','treated_by_name']]);
  if (models.ActivityLog) additions.push([models.ActivityLog, ['description']]);
  await db.transaction(async transaction => {
    // Serialize this migration when multiple Node processes start together.
    if (db.getDialect() === 'postgres') {
      await db.query('SELECT pg_advisory_xact_lock(791204631)', { transaction });
    }
    if (models.ReceptionAlert) additions.push([models.ReceptionAlert, ['eventId','threadId','messageId']]);
    if (models.StaffThread) await models.StaffThread.sync({transaction});
    if (models.StaffMessage) await models.StaffMessage.sync({transaction});
    if (models.PushKey) await models.PushKey.sync({transaction});
    if (models.PushDevice) await models.PushDevice.sync({transaction});
    if (models.BalanceClearance) await models.BalanceClearance.sync({transaction});
    if (models.BookingRevision) await models.BookingRevision.sync({transaction});
    if (models.StayExtension) await models.StayExtension.sync({transaction});
    if (models.HotelSettings) await models.HotelSettings.sync({transaction});
    const query = db.getQueryInterface();
    for (const [model, fields] of additions) {
      await model.sync({ transaction });
      const table = model.getTableName();
      const columns = await query.describeTable(table, { transaction });
      for (const name of fields) {
        if (!Object.prototype.hasOwnProperty.call(columns, name)) {
          await query.addColumn(table, name, model.rawAttributes[name], { transaction });
        }
      }
    }
  });
}
module.exports = ensureStartupSchema;
