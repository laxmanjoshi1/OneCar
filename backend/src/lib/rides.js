const Booking = require('../models/Booking');

const ACTIVE = ['accepted', 'arrived', 'ongoing'];
const SEARCH_GRACE_MIN = 15;   // a ride nobody accepted expires this long after its pickup time

let lastRun = 0;
/** Expire rides that nobody accepted (and unpaid online bookings). Cheap; runs at most every 10 s per instance. */
async function expireStale() {
  if (Date.now() - lastRun < 10000) return;
  lastRun = Date.now();
  const now = Date.now();
  const reason = 'No driver accepted in time.';
  const searching = { status: 'searching', pickup_at: { $lt: new Date(now - SEARCH_GRACE_MIN * 60000) } };
  await Booking.updateMany({ ...searching, payment_status: 'paid' }, { $set: { status: 'expired', status_reason: reason, commission_status: 'void', payment_status: 'refund_due' } });
  await Booking.updateMany(searching, { $set: { status: 'expired', status_reason: reason, commission_status: 'void' } });
  await Booking.updateMany({ status: 'awaiting_payment', created_at: { $lt: new Date(now - 30 * 60000) } }, { $set: { status: 'expired', status_reason: 'Payment was not completed.', commission_status: 'void' } });
}
module.exports = { ACTIVE, expireStale };
