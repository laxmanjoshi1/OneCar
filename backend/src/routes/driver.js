const router = require('express').Router();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const mongoose = require('mongoose');
const rateLimit = require('express-rate-limit');
const Driver = require('../models/Driver');
const Booking = require('../models/Booking');
const { getCommissionPercent } = require('../models/Setting');
const { CATEGORIES, splitFare, haversineKm } = require('../lib/fare');
const { ACTIVE, expireStale } = require('../lib/rides');
const { text, normalizeIndianPhone, normalizeRegistration, startOfDayIST, round2, asyncRoute } = require('../lib/util');
const { ok, fail } = require('../middleware/auth');
const { cookieOpts } = require('./auth');

const isId = v => mongoose.isValidObjectId(v) && String(v).length === 24;
const RADIUS_KM = () => Math.max(1, Number(process.env.DRIVER_RADIUS_KM || 15));   // how far from the pickup a driver can see requests
const regenerate = req => new Promise((resolve, reject) => req.session.regenerate(e => (e ? reject(e) : resolve())));
const authLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 15, standardHeaders: true, legacyHeaders: false });

const publicDriver = d => ({ id: String(d._id), full_name: d.full_name, phone: d.phone, status: d.status, online: d.online, vehicle: d.vehicle, city: d.city });

// ---- Registration & session (a new driver can sign in only after an admin approves them) ----------------
router.post('/register', authLimit, asyncRoute(async (req, res) => {
  const b = req.body || {};
  const full_name = text(b.full_name), phone = normalizeIndianPhone(b.phone), password = b.password;
  const license = text(b.license_number).replace(/\s+/g, '').toUpperCase(), city = text(b.city).slice(0, 80);
  const vehicle = { name: text(b.vehicle_name), category: text(b.vehicle_category), registration_number: normalizeRegistration(b.registration_number), fuel_type: text(b.fuel_type) || 'Petrol', seats: Number(b.seats) };
  if (full_name.length < 2 || full_name.length > 120) return fail(res, 'Enter your full name.', 422);
  if (!phone) return fail(res, 'Enter a valid 10-digit Indian mobile number.', 422);
  if (typeof password !== 'string' || password.length < 8 || password.length > 128 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) return fail(res, 'Password must be 8–128 characters with at least one letter and one number.', 422);
  if (!/^[A-Z0-9-]{5,20}$/.test(license)) return fail(res, 'Enter your driving licence number (5–20 letters/digits).', 422);
  if (!vehicle.name || vehicle.name.length > 80) return fail(res, 'Enter your vehicle name, e.g. Maruti Dzire.', 422);
  if (!CATEGORIES.includes(vehicle.category)) return fail(res, 'Choose a vehicle category.', 422);
  if (!vehicle.registration_number) return fail(res, 'Enter a valid vehicle registration number, e.g. MH02AB1234.', 422);
  if (!Number.isInteger(vehicle.seats) || vehicle.seats < 1 || vehicle.seats > 8) return fail(res, 'Seats must be between 1 and 8.', 422);

  const existing = await Driver.findOne({ phone }).select('+password_hash');
  if (existing?.password_hash) return fail(res, 'This phone number is already registered. Sign in, or wait for admin approval.', 409);
  if (await Driver.exists({ 'vehicle.registration_number': vehicle.registration_number, ...(existing ? { _id: { $ne: existing._id } } : {}) })) return fail(res, 'This vehicle is already registered.', 409);

  const fields = { full_name, phone, license_number: license, city: city || undefined, vehicle, password_hash: await bcrypt.hash(password, 12), status: 'pending', status_reason: undefined };
  if (existing) { existing.set(fields); await existing.save(); } else await Driver.create(fields);   // (an old admin-created record without a password is claimed here)
  ok(res, { message: 'Registration submitted. You can sign in as soon as an administrator approves it.' }, 201);
}));

router.post('/login', authLimit, asyncRoute(async (req, res) => {
  const phone = normalizeIndianPhone(req.body?.phone), password = req.body?.password;
  if (!phone || typeof password !== 'string') return fail(res, 'Enter your mobile number and password.', 422);
  const d = await Driver.findOne({ phone }).select('+password_hash');
  if (!d || !d.password_hash || !(await bcrypt.compare(password, d.password_hash))) return fail(res, 'Invalid mobile number or password.', 401);
  if (d.status === 'pending') return fail(res, 'Your registration is waiting for admin approval. Please try again later.', 403);
  if (d.status === 'rejected') return fail(res, `Your registration was not approved.${d.status_reason ? ` Reason: ${d.status_reason}` : ''}`, 403);
  if (d.status === 'suspended') return fail(res, `Your account is suspended.${d.status_reason ? ` Reason: ${d.status_reason}` : ''}`, 403);
  await regenerate(req);
  req.session.driver = { id: String(d._id) };
  req.session.cookie.maxAge = (req.get('x-client') === 'mobile' ? 30 : 7) * 24 * 3600 * 1000;   // drivers stay signed in for a week (30 days in the app)
  ok(res, publicDriver(d));
}));

router.post('/logout', (req, res) => req.session.destroy(() => { res.clearCookie('onecar.sid', cookieOpts()); res.json({ message: 'Signed out.' }); }));

// Everything below needs an approved driver. The account is re-checked on every call, so a suspension takes effect at once.
router.use(asyncRoute(async (req, res, next) => {
  const id = req.session?.driver?.id;
  if (!id) return fail(res, 'Please sign in as a driver.', 401);
  const d = await Driver.findById(id);
  if (!d || d.status !== 'approved') return fail(res, 'Your driver account is not active.', 401);
  req.driver = d; next();
}));

// ---- One poll gives the portal everything: profile, current ride, upcoming rides, nearby requests -----------
const rideView = (b, pct) => ({
  id: String(b._id), booking_reference: b.booking_reference, status: b.status, ride_now: b.ride_now,
  customer_name: b.customer_name, customer_phone: b.customer_phone,
  pickup_location: b.pickup_location, destination: b.destination,
  pickup_lat: b.pickup_lat, pickup_lng: b.pickup_lng, destination_lat: b.destination_lat, destination_lng: b.destination_lng,
  distance_km: b.distance_km, duration_minutes: b.duration_minutes, pickup_at: b.pickup_at,
  total_fare: b.total_fare, payment_method: b.payment_method, payment_status: b.payment_status,
  your_earning: b.driver_earning || splitFare(b.total_fare, pct).driver_earning,
  pin_attempts_left: Math.max(0, 5 - (b.pin_attempts || 0))
});

router.get('/state', asyncRoute(async (req, res) => {
  await expireStale();
  const d = req.driver, now = Date.now(), pct = await getCommissionPercent();
  const mine = await Booking.find({ driver: d._id, status: { $in: ACTIVE } }).sort({ pickup_at: 1 });
  const active = mine.find(b => ['arrived', 'ongoing'].includes(b.status)) || mine.find(b => b.pickup_at.getTime() <= now + 3600000) || null;
  const upcoming = mine.filter(b => b !== active);

  let requests = [];
  if (d.online && !active && Number.isFinite(d.lat) && Number.isFinite(d.lng)) {
    const open = await Booking.find({ status: 'searching', vehicle_category: d.vehicle.category, declined_by: { $ne: d._id } }).sort({ pickup_at: 1 }).limit(50);
    requests = open
      .map(b => ({ b, km: haversineKm(d.lat, d.lng, b.pickup_lat, b.pickup_lng) }))
      .filter(({ b, km }) => km <= RADIUS_KM() && !mine.some(m => m.pickup_at < b.ends_at && m.ends_at > b.pickup_at))
      .sort((a, c) => a.km - c.km).slice(0, 10)
      .map(({ b, km }) => ({ ...rideView(b, pct), customer_phone: undefined, customer_name: b.customer_name.split(' ')[0], pickup_distance_km: round2(km) }));
  }
  ok(res, { driver: publicDriver(d), active: active && rideView(active, pct), upcoming: upcoming.map(b => rideView(b, pct)), requests, server_time: new Date() });
}));

router.post('/online', asyncRoute(async (req, res) => {
  const online = req.body?.online === true;
  if (!online && await Booking.exists({ driver: req.driver._id, status: { $in: ['arrived', 'ongoing'] } })) return fail(res, 'Finish your current ride before going offline.', 409);
  await Driver.updateOne({ _id: req.driver._id }, { $set: { online } });
  ok(res, { online });
}));

// Live location from the driver's phone (every ~4 s during a ride, ~10 s while waiting for requests).
router.post('/location', asyncRoute(async (req, res) => {
  const lat = Number(req.body?.lat), lng = Number(req.body?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 6 || lat > 38 || lng < 68 || lng > 98) return fail(res, 'Invalid location.', 422);
  const last = req.driver.location_at?.getTime() || 0;
  if (Date.now() - last < 1500) return ok(res, { skipped: true });   // ignore bursts
  const heading = Number(req.body?.heading), accuracy = Number(req.body?.accuracy);
  await Driver.updateOne({ _id: req.driver._id }, { $set: { lat, lng, location_at: new Date(), heading: Number.isFinite(heading) && heading >= 0 && heading <= 360 ? heading : null, accuracy: Number.isFinite(accuracy) ? Math.round(accuracy) : null } });
  ok(res, { saved: true });
}));

// ---- Ride actions --------------------------------------------------------------------------------------
router.use('/rides/:id', (req, res, next) => (isId(req.params.id) ? next() : fail(res, 'Invalid ride id.', 422)));
const unavailable = res => fail(res, 'This ride is no longer available for that action.', 409);

router.post('/rides/:id/accept', asyncRoute(async (req, res) => {
  const d = req.driver;
  if (!d.online) return fail(res, 'Go online first.', 409);
  const b = await Booking.findOne({ _id: req.params.id, status: 'searching', vehicle_category: d.vehicle.category });
  if (!b) return fail(res, 'This ride is no longer available.', 409);
  if (await Booking.exists({ driver: d._id, status: { $in: ACTIVE }, pickup_at: { $lt: b.ends_at }, ends_at: { $gt: b.pickup_at } })) return fail(res, 'This overlaps with a ride you already accepted.', 409);
  // Atomic: if two drivers tap at once, only one update matches status "searching".
  const r = await Booking.findOneAndUpdate({ _id: b._id, status: 'searching' }, { $set: {
    status: 'accepted', driver: d._id, driver_name: d.full_name, driver_phone: d.phone, vehicle_name: d.vehicle.name, vehicle_registration: d.vehicle.registration_number,
    accepted_at: new Date(), commission_status: 'expected', ...splitFare(b.total_fare, await getCommissionPercent()) } }, { new: true });
  if (!r) return fail(res, 'Another driver just took this ride.', 409);
  ok(res, { id: String(r._id), status: r.status });
}));

router.post('/rides/:id/decline', asyncRoute(async (req, res) => {
  await Booking.updateOne({ _id: req.params.id, status: 'searching' }, { $addToSet: { declined_by: req.driver._id } });
  ok(res, { declined: true });
}));

router.post('/rides/:id/arrived', asyncRoute(async (req, res) => {
  const r = await Booking.findOneAndUpdate({ _id: req.params.id, driver: req.driver._id, status: 'accepted' }, { $set: { status: 'arrived', arrived_at: new Date() } }, { new: true });
  if (!r) return unavailable(res);
  ok(res, { status: r.status });
}));

// Starting the ride needs the customer's 4-digit PIN. 5 wrong tries lock the ride (an admin can cancel it).
router.post('/rides/:id/start', asyncRoute(async (req, res) => {
  const b = await Booking.findOne({ _id: req.params.id, driver: req.driver._id, status: { $in: ['accepted', 'arrived'] } }).select('+ride_pin');
  if (!b) return unavailable(res);
  if ((b.pin_attempts || 0) >= 5) return fail(res, 'Too many wrong PIN attempts. Ask the customer to cancel, or contact the admin.', 429);
  const pin = text(req.body?.pin), real = String(b.ride_pin || '');
  if (pin.length !== 4 || real.length !== 4 || !crypto.timingSafeEqual(Buffer.from(pin), Buffer.from(real))) {
    await Booking.updateOne({ _id: b._id }, { $inc: { pin_attempts: 1 } });
    return fail(res, `Wrong PIN. ${Math.max(0, 4 - (b.pin_attempts || 0))} attempt(s) left.`, 403);
  }
  const r = await Booking.findOneAndUpdate({ _id: b._id, status: { $in: ['accepted', 'arrived'] } }, { $set: { status: 'ongoing', started_at: new Date() } }, { new: true });
  if (!r) return unavailable(res);
  ok(res, { status: r.status });
}));

router.post('/rides/:id/complete', asyncRoute(async (req, res) => {
  const b = await Booking.findOne({ _id: req.params.id, driver: req.driver._id, status: 'ongoing' });
  if (!b) return unavailable(res);
  const set = { status: 'completed', completed_at: new Date(), commission_status: 'earned', ...splitFare(b.total_fare, b.commission_rate ?? await getCommissionPercent()) };
  if (b.payment_method === 'cash') { set.payment_status = 'paid'; set.paid_at = new Date(); }   // the driver collected the cash
  const r = await Booking.findOneAndUpdate({ _id: b._id, status: 'ongoing' }, { $set: set }, { new: true });
  if (!r) return unavailable(res);
  ok(res, { status: r.status });
}));

// A driver who drops a ride before starting it puts it back in the pool for other drivers.
router.post('/rides/:id/cancel', asyncRoute(async (req, res) => {
  const r = await Booking.findOneAndUpdate({ _id: req.params.id, driver: req.driver._id, status: { $in: ['accepted', 'arrived'] } }, {
    $set: { status: 'searching', commission_status: 'none', commission_amount: 0, driver_earning: 0 },
    $unset: { driver: '', driver_name: '', driver_phone: '', vehicle_name: '', vehicle_registration: '', accepted_at: '', arrived_at: '' },
    $addToSet: { declined_by: req.driver._id } }, { new: true });
  if (!r) return unavailable(res);
  ok(res, { status: r.status });
}));

// ---- Earnings ------------------------------------------------------------------------------------------
router.get('/earnings', asyncRoute(async (req, res) => {
  const rides = await Booking.find({ driver: req.driver._id, status: 'completed' }).sort({ completed_at: -1 }).limit(500)
    .select('booking_reference pickup_location destination completed_at total_fare driver_earning commission_amount payment_method');
  const today = startOfDayIST().getTime(), week = today - 6 * 864e5, month = today - 29 * 864e5;
  const sum = from => { const r = rides.filter(x => x.completed_at && x.completed_at.getTime() >= from); return { rides: r.length, earnings: round2(r.reduce((a, x) => a + x.driver_earning, 0)), fares: round2(r.reduce((a, x) => a + x.total_fare, 0)) }; };
  ok(res, { today: sum(today), week: sum(week), month: sum(month), recent: rides.slice(0, 30) });
}));

module.exports = router;
