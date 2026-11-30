const router = require('express').Router();
const Booking = require('../models/Booking');
const Customer = require('../models/Customer');
const Driver = require('../models/Driver');
const razorpay = require('../lib/razorpay');
const { CATEGORIES, endsAt } = require('../lib/fare');
const { quoteFor } = require('../lib/pricing');
const { expireStale } = require('../lib/rides');
const { text, validEmail, normalizeIndianPhone, parseIST, ref, makePin, asyncRoute } = require('../lib/util');
const { ok, fail } = require('../middleware/auth');

const MIN_LEAD_MS = () => Math.max(0, Number(process.env.MIN_LEAD_MINUTES ?? 30)) * 60000;   // scheduled rides only
const CUSTOMER_CAN_CANCEL = ['awaiting_payment', 'searching', 'accepted', 'arrived'];

router.post('/', asyncRoute(async (req, res) => {
  const b = req.body || {};
  const name = text(b.customer_name), email = text(b.customer_email || '').toLowerCase(), phone = normalizeIndianPhone(b.customer_phone);
  const category = text(b.vehicle_category);
  const pickup = text(b.pickup_location), destination = text(b.destination);
  const km = Number(b.distance_km), minutes = Math.round(Number(b.duration_minutes));
  const coords = ['pickup_lat', 'pickup_lng', 'destination_lat', 'destination_lng'].map(k => Number(b[k]));
  const method = b.payment_method;
  const rideNow = b.ride_now === true;

  if (name.length < 2 || name.length > 120) return fail(res, 'Enter your full name.', 422);
  if (!phone) return fail(res, 'Enter a valid 10-digit Indian mobile number (e.g. 98XXXXXXXX).', 422);
  if (email && !validEmail(email)) return fail(res, 'Enter a valid email address or leave it blank.', 422);
  if (!CATEGORIES.includes(category)) return fail(res, 'Select a valid vehicle category.', 422);
  if (!pickup || pickup.length > 255 || !destination || destination.length > 255 || (pickup === destination)) return fail(res, 'Pickup and destination must be different valid locations.', 422);
  if (!Number.isFinite(km) || km <= 0 || km > 2000 || !Number.isFinite(minutes) || minutes < 1 || minutes > 3000 || coords.some(n => !Number.isFinite(n))) return fail(res, 'Invalid route details.', 422);
  if (coords[0] < 6 || coords[0] > 38 || coords[2] < 6 || coords[2] > 38 || coords[1] < 68 || coords[1] > 98 || coords[3] < 68 || coords[3] > 98) return fail(res, 'Pickup and destination must be within India.', 422);
  if (!['cash', 'online'].includes(method)) return fail(res, 'Unsupported payment method.', 422);
  if (method === 'online' && !razorpay.enabled()) return fail(res, 'Online payment is not available right now. Please choose cash.', 422);

  const now = Date.now();
  let pickupAt;
  if (rideNow) {
    pickupAt = new Date(now);
    const live = await Driver.countDocuments({ status: 'approved', online: true, 'vehicle.category': category, location_at: { $gt: new Date(now - 120000) } });
    if (!live) return fail(res, 'No drivers are online in this category right now. Try another category, or schedule the ride for later.', 409);
  } else {
    pickupAt = parseIST(text(b.pickup_date), text(b.pickup_time));
    if (!pickupAt) return fail(res, 'Choose a valid pickup date and time.', 422);
    if (pickupAt.getTime() < now + MIN_LEAD_MS()) return fail(res, `Scheduled pickup must be at least ${Math.round(MIN_LEAD_MS() / 60000)} minutes from now.`, 422);
  }

  const { fare } = await quoteFor(category, km);

  // Customer: signed-in user, else match/create a guest profile by phone.
  let customer = null;
  const signedIn = req.customerUser || req.session?.customer;
  if (signedIn) customer = await Customer.findById(signedIn.id);
  if (!customer) customer = await Customer.findOne({ phone });
  if (customer) {
    if (!customer.password_hash) customer.full_name = name;
    if (email && !customer.email && !(await Customer.exists({ email }))) customer.email = email;
    await customer.save();
  } else {
    const emailTaken = email ? await Customer.exists({ email }) : null;
    customer = await Customer.create({ full_name: name, phone, email: email && !emailTaken ? email : undefined });
  }

  const bookingRef = ref('OC');
  const order = method === 'online' ? await razorpay.createOrder(fare, bookingRef) : null;
  const booking = await Booking.create({
    booking_reference: bookingRef, customer: customer._id, customer_name: name, customer_phone: phone, customer_email: email || undefined,
    vehicle_category: category, pickup_location: pickup, destination,
    pickup_lat: coords[0], pickup_lng: coords[1], destination_lat: coords[2], destination_lng: coords[3],
    distance_km: Math.round(km * 1000) / 1000, duration_minutes: minutes, pickup_at: pickupAt, ends_at: endsAt(pickupAt, minutes), ride_now: rideNow,
    total_fare: fare, currency: 'INR', payment_method: method,
    payment_status: method === 'cash' ? 'pending_cash' : 'pending', razorpay_order_id: order?.id,
    status: method === 'cash' ? 'searching' : 'awaiting_payment',   // online rides go to drivers only after payment is verified
    ride_pin: makePin()
  });

  const json = booking.toJSON();
  delete json.ride_pin;   // the customer reads the PIN on the tracking page
  if (method === 'online') json.razorpay = { key_id: razorpay.keyId(), order_id: booking.razorpay_order_id, amount: Math.round(booking.total_fare * 100), currency: 'INR' };
  ok(res, json, 201);
}));

// Called by the browser after Razorpay Checkout succeeds. The signature is verified server-side.
router.post('/payment/verify', asyncRoute(async (req, res) => {
  const reference = text(req.body.booking_reference), orderId = text(req.body.razorpay_order_id), paymentId = text(req.body.razorpay_payment_id), signature = text(req.body.razorpay_signature);
  const booking = await Booking.findOne({ booking_reference: reference, razorpay_order_id: orderId });
  if (!booking) return fail(res, 'Booking not found.', 404);
  if (booking.payment_status === 'paid') return ok(res, { payment_status: 'paid' });
  if (!razorpay.verifySignature(orderId, paymentId, signature)) return fail(res, 'Payment could not be verified.', 400);
  booking.payment_status = 'paid'; booking.razorpay_payment_id = paymentId; booking.paid_at = new Date();
  if (booking.status === 'awaiting_payment') booking.status = 'searching';   // now visible to drivers
  await booking.save();
  ok(res, { payment_status: 'paid' });
}));

// Public: the customer follows their own ride. Needs the reference AND the phone number used to book.
// Polled every few seconds by the tracking page, so it also carries the driver's live location.
router.get('/track', asyncRoute(async (req, res) => {
  const reference = text(req.query.reference).toUpperCase(), phone = normalizeIndianPhone(req.query.phone);
  if (!reference || !phone) return fail(res, 'Enter your booking reference and the mobile number you booked with.', 422);
  await expireStale();
  const b = await Booking.findOne({ booking_reference: reference, customer_phone: phone }).select('+ride_pin');
  if (!b) return fail(res, 'No booking found with these details. Check the reference and phone number.', 404);

  const live = ['accepted', 'arrived', 'ongoing'].includes(b.status);
  let driverLocation = null;
  if (live && b.driver) {
    const d = await Driver.findById(b.driver).select('lat lng heading accuracy location_at');
    if (d?.location_at) driverLocation = { lat: d.lat, lng: d.lng, heading: d.heading ?? null, accuracy: d.accuracy ?? null, updated_at: d.location_at };
  }
  ok(res, {
    booking_reference: b.booking_reference, status: b.status, status_reason: b.status_reason || null, ride_now: b.ride_now,
    customer_name: b.customer_name, customer_phone: b.customer_phone,
    vehicle_category: b.vehicle_category, pickup_location: b.pickup_location, destination: b.destination,
    pickup_lat: b.pickup_lat, pickup_lng: b.pickup_lng, destination_lat: b.destination_lat, destination_lng: b.destination_lng,
    distance_km: b.distance_km, duration_minutes: b.duration_minutes, pickup_at: b.pickup_at, total_fare: b.total_fare,
    payment_method: b.payment_method, payment_status: b.payment_status,
    ride_pin: ['accepted', 'arrived'].includes(b.status) ? b.ride_pin : null,   // only until the ride starts
    driver: live && b.driver ? { name: b.driver_name, phone: b.driver_phone, vehicle_name: b.vehicle_name, vehicle_registration: b.vehicle_registration } : null,
    driver_location: driverLocation,
    razorpay: b.status === 'awaiting_payment' && b.razorpay_order_id ? { key_id: razorpay.keyId(), order_id: b.razorpay_order_id, amount: Math.round(b.total_fare * 100), currency: 'INR' } : null,
    updated_at: b.updated_at, server_time: new Date()
  });
}));

// The customer cancels their own ride (not once it has started).
router.post('/cancel', asyncRoute(async (req, res) => {
  const reference = text(req.body.booking_reference).toUpperCase(), phone = normalizeIndianPhone(req.body.phone);
  const b = reference && phone ? await Booking.findOne({ booking_reference: reference, customer_phone: phone }) : null;
  if (!b) return fail(res, 'Booking not found.', 404);
  const r = await Booking.findOneAndUpdate({ _id: b._id, status: { $in: CUSTOMER_CAN_CANCEL } },
    { $set: { status: 'cancelled', cancelled_by: 'customer', status_reason: text(req.body.reason).slice(0, 300) || 'Cancelled by customer.', commission_status: 'void', ...(b.payment_status === 'paid' ? { payment_status: 'refund_due' } : {}) } }, { new: true });
  if (!r) return fail(res, 'This ride can no longer be cancelled.', 409);
  ok(res, { status: r.status });
}));

module.exports = router;
