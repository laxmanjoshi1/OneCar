const router = require('express').Router();
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const rateLimit = require('express-rate-limit');
const Admin = require('../models/Admin');
const Booking = require('../models/Booking');
const Customer = require('../models/Customer');
const Driver = require('../models/Driver');
const { getCommissionPercent, setCommissionPercent, getRates, setRates } = require('../models/Setting');
const { CATEGORIES } = require('../lib/fare');
const { ACTIVE, expireStale } = require('../lib/rides');
const { text, validEmail, round2, startOfDayIST, normalizeRegistration, asyncRoute } = require('../lib/util');
const { ok, fail, requireAdmin } = require('../middleware/auth');
const { cookieOpts } = require('./auth');

const isId = v => mongoose.isValidObjectId(v) && String(v).length === 24;

// ---- Session ---------------------------------------------------------------
router.post('/login', rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false }), asyncRoute(async (req, res) => {
  const email = text(req.body.email).toLowerCase(), password = req.body.password;
  if (!validEmail(email) || typeof password !== 'string') return fail(res, 'Enter a valid email and password.', 422);
  const user = await Admin.findOne({ email }).select('+password_hash');
  if (!user || !user.active || !(await bcrypt.compare(password, user.password_hash))) return fail(res, 'Invalid credentials.', 401);
  await new Promise((resolve, reject) => req.session.regenerate(e => (e ? reject(e) : resolve())));
  req.session.admin = { id: String(user._id), name: user.full_name, email: user.email, role: user.role };
  ok(res, req.session.admin);
}));
router.get('/me', requireAdmin, (req, res) => ok(res, req.session.admin));
router.post('/logout', requireAdmin, (req, res) => req.session.destroy(() => { res.clearCookie('onecar.sid', cookieOpts()); res.json({ message: 'Signed out.' }); }));

router.use(requireAdmin);

router.post('/password', asyncRoute(async (req, res) => {
  const { current_password: cur, new_password: next } = req.body || {};
  if (typeof cur !== 'string' || typeof next !== 'string' || next.length < 12 || next.length > 128 || !/[A-Za-z]/.test(next) || !/\d/.test(next)) return fail(res, 'New password must be 12–128 characters with letters and numbers.', 422);
  const admin = await Admin.findById(req.session.admin.id).select('+password_hash');
  if (!admin || !(await bcrypt.compare(cur, admin.password_hash))) return fail(res, 'Current password is incorrect.', 403);
  admin.password_hash = await bcrypt.hash(next, 12); await admin.save();
  ok(res, { message: 'Password updated.' });
}));

// ---- Dashboard -------------------------------------------------------------
router.get('/dashboard', asyncRoute(async (req, res) => {
  await expireStale();
  const [byStatus, money, today, drivers, online, percent] = await Promise.all([
    Booking.aggregate([{ $group: { _id: '$status', n: { $sum: 1 }, gross: { $sum: '$total_fare' } } }]),
    Booking.aggregate([{ $group: { _id: '$commission_status', commission: { $sum: '$commission_amount' } } }]),
    Booking.countDocuments({ created_at: { $gte: startOfDayIST() } }),
    Driver.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    Driver.countDocuments({ status: 'approved', online: true, location_at: { $gt: new Date(Date.now() - 120000) } }),
    getCommissionPercent()
  ]);
  const n = s => byStatus.find(x => x._id === s)?.n || 0;
  const m = s => money.find(x => x._id === s)?.commission || 0;
  const d = s => drivers.find(x => x._id === s)?.n || 0;
  ok(res, {
    pending_drivers: d('pending'), approved_drivers: d('approved'), online_drivers: online,
    searching_rides: n('searching'), active_rides: ACTIVE.reduce((a, s) => a + n(s), 0), completed_rides: n('completed'),
    cancelled_rides: n('cancelled') + n('expired'), rides_today: today,
    completed_revenue: byStatus.find(x => x._id === 'completed')?.gross || 0,
    commission_percent: percent, commission_earned: round2(m('earned')), commission_expected: round2(m('expected'))
  });
}));

// ---- Rides (read-only; drivers accept them, the admin can only cancel) ------------
router.get('/bookings', asyncRoute(async (req, res) => {
  await expireStale();
  const q = {}, status = text(req.query.status);
  if (status) q.status = status;
  ok(res, await Booking.find(q).select('-declined_by').sort({ created_at: -1 }).limit(500));
}));

router.post('/bookings/:id/cancel', asyncRoute(async (req, res) => {
  if (!isId(req.params.id)) return fail(res, 'Invalid booking id.', 422);
  const reason = text(req.body?.reason).slice(0, 300);
  if (reason.length < 3) return fail(res, 'Please give a short reason for cancelling.', 422);
  const b = await Booking.findById(req.params.id);
  if (!b) return fail(res, 'Booking not found.', 404);
  const r = await Booking.findOneAndUpdate({ _id: b._id, status: { $in: ['awaiting_payment', 'searching', ...ACTIVE] } },
    { $set: { status: 'cancelled', cancelled_by: 'admin', status_reason: reason, commission_status: 'void', ...(b.payment_status === 'paid' ? { payment_status: 'refund_due' } : {}) } }, { new: true });
  if (!r) return fail(res, 'This ride is already finished.', 409);
  ok(res, r);
}));

// ---- Drivers: approve registrations, suspend, edit, delete -----------------------
router.get('/drivers', asyncRoute(async (req, res) => {
  const [drivers, stats] = await Promise.all([
    Driver.find().sort({ created_at: -1 }),
    Booking.aggregate([{ $match: { driver: { $ne: null }, status: 'completed' } }, { $group: { _id: '$driver', rides: { $sum: 1 }, earned: { $sum: '$driver_earning' } } }])
  ]);
  const map = new Map(stats.map(s => [String(s._id), s]));
  const fresh = Date.now() - 120000;
  ok(res, drivers.map(d => ({ ...d.toJSON(), status: d.status || 'pending', live: Boolean(d.online && d.location_at && d.location_at.getTime() > fresh), rides: map.get(String(d._id))?.rides || 0, earned: round2(map.get(String(d._id))?.earned || 0) })));
}));

router.post('/drivers/:id/status', asyncRoute(async (req, res) => {
  if (!isId(req.params.id)) return fail(res, 'Invalid driver id.', 422);
  const status = text(req.body?.status), reason = text(req.body?.reason).slice(0, 300);
  if (!['approved', 'rejected', 'suspended'].includes(status)) return fail(res, 'Invalid status.', 422);
  if (status !== 'approved' && reason.length < 3) return fail(res, 'Please give a short reason (the driver will see it).', 422);
  const d = await Driver.findById(req.params.id).select('+password_hash');
  if (!d) return fail(res, 'Driver not found.', 404);
  if (status === 'approved' && (!d.password_hash || !d.vehicle?.category || !d.vehicle?.registration_number)) return fail(res, 'This driver has not completed registration (password and vehicle details are missing).', 409);
  if (status !== 'approved' && await Booking.exists({ driver: d._id, status: { $in: ACTIVE } })) return fail(res, 'This driver has accepted rides. Cancel or finish them first.', 409);
  d.set({ status, status_reason: status === 'approved' ? undefined : reason, decided_at: new Date(), decided_by: req.session.admin.id });
  if (status !== 'approved') d.online = false;
  await d.save();
  ok(res, d);
}));

router.patch('/drivers/:id', asyncRoute(async (req, res) => {
  if (!isId(req.params.id)) return fail(res, 'Invalid driver id.', 422);
  const b = req.body || {}, set = {};
  if (b.full_name !== undefined) { const v = text(b.full_name); if (v.length < 2 || v.length > 120) return fail(res, 'Name must be 2–120 characters.', 422); set.full_name = v; }
  if (b.city !== undefined) set.city = text(b.city).slice(0, 80) || undefined;
  if (b.notes !== undefined) set.notes = text(b.notes).slice(0, 500) || undefined;
  if (b.vehicle_category !== undefined) { if (!CATEGORIES.includes(b.vehicle_category)) return fail(res, 'Invalid category.', 422); set['vehicle.category'] = b.vehicle_category; }
  if (b.registration_number !== undefined) { const v = normalizeRegistration(b.registration_number); if (!v) return fail(res, 'Invalid registration number.', 422); set['vehicle.registration_number'] = v; }
  if (b.vehicle_name !== undefined) set['vehicle.name'] = text(b.vehicle_name).slice(0, 80);
  try {
    const d = await Driver.findByIdAndUpdate(req.params.id, { $set: set }, { new: true, runValidators: true });
    if (!d) return fail(res, 'Driver not found.', 404);
    ok(res, d);
  } catch (e) { if (e.code === 11000) return fail(res, 'That registration number belongs to another driver.', 409); throw e; }
}));

router.delete('/drivers/:id', asyncRoute(async (req, res) => {
  if (!isId(req.params.id)) return fail(res, 'Invalid driver id.', 422);
  if (await Booking.exists({ driver: req.params.id, status: { $in: ACTIVE } })) return fail(res, 'This driver has accepted rides. Cancel or finish them first.', 409);
  const r = await Driver.findByIdAndDelete(req.params.id);
  if (!r) return fail(res, 'Driver not found.', 404);
  ok(res, { message: 'Driver deleted.' });   // past rides keep their own driver/vehicle snapshot
}));

// ---- Earnings: commission report + the settings that drive it --------------------
router.get('/commission', asyncRoute(async (req, res) => {
  const range = text(req.query.range) || 'all';
  const now = Date.now(), match = { commission_status: { $in: ['expected', 'earned'] } };
  const days = { '7d': 7, '30d': 30, '90d': 90 }[range];
  if (days) match.pickup_at = { $gte: new Date(now - days * 864e5) };
  else if (range === 'month') { const n = new Date(now + 5.5 * 3600e3); match.pickup_at = { $gte: new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), 1) - 5.5 * 3600e3) }; }
  else if (range !== 'all') return fail(res, 'Invalid range.', 422);

  const [totals, byCategory, rows, percent, rates] = await Promise.all([
    Booking.aggregate([{ $match: match }, { $group: { _id: '$commission_status', commission: { $sum: '$commission_amount' }, gross: { $sum: '$total_fare' }, driver: { $sum: '$driver_earning' }, rides: { $sum: 1 } } }]),
    Booking.aggregate([{ $match: { ...match, commission_status: 'earned' } }, { $group: { _id: '$vehicle_category', commission: { $sum: '$commission_amount' }, gross: { $sum: '$total_fare' }, rides: { $sum: 1 } } }, { $sort: { commission: -1 } }]),
    Booking.find(match).sort({ pickup_at: -1 }).limit(500).select('booking_reference customer_name vehicle_category driver_name vehicle_registration pickup_at total_fare commission_rate commission_amount driver_earning commission_status status'),
    getCommissionPercent(), getRates()
  ]);
  const t = s => totals.find(x => x._id === s) || { commission: 0, gross: 0, driver: 0, rides: 0 };
  ok(res, {
    range, commission_percent: percent, rates,
    earned: { commission: round2(t('earned').commission), gross: t('earned').gross, driver_payout: round2(t('earned').driver), rides: t('earned').rides },
    expected: { commission: round2(t('expected').commission), gross: t('expected').gross, rides: t('expected').rides },
    by_category: byCategory.map(c => ({ category: c._id, commission: round2(c.commission), gross: c.gross, rides: c.rides })),
    rows
  });
}));

router.patch('/settings', asyncRoute(async (req, res) => {
  const { commission_percent: pct, rates } = req.body || {};
  if (pct !== undefined) {
    const p = Number(pct);
    if (!Number.isFinite(p) || p < 0 || p > 50) return fail(res, 'Commission must be between 0% and 50%.', 422);
    await setCommissionPercent(p);
  }
  if (rates !== undefined) {
    const next = await getRates();
    for (const c of CATEGORIES) {
      if (!rates?.[c]) continue;
      const base = Number(rates[c].base_fare), per = Number(rates[c].per_km);
      if (!Number.isFinite(base) || !Number.isFinite(per) || base < 0 || per < 0 || base > 100000 || per > 100000) return fail(res, `Invalid price for ${c}.`, 422);
      next[c] = { ...next[c], base_fare: base, per_km: per };
    }
    await setRates(next);
  }
  ok(res, { message: 'Settings saved. New commission and prices apply to rides booked or accepted from now on.' });
}));

// ---- Customers ------------------------------------------------------------------
router.get('/customers', asyncRoute(async (req, res) => {
  const [customers, counts] = await Promise.all([
    Customer.find().select('+password_hash').sort({ created_at: -1 }).limit(500),
    Booking.aggregate([{ $group: { _id: '$customer', bookings: { $sum: 1 }, spent: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, '$total_fare', 0] } } } }])
  ]);
  const map = new Map(counts.map(c => [String(c._id), c]));
  ok(res, customers.map(c => ({ ...c.toJSON(), has_account: Boolean(c.password_hash), bookings: map.get(String(c._id))?.bookings || 0, completed_spend: map.get(String(c._id))?.spent || 0 })));
}));

module.exports = router;
