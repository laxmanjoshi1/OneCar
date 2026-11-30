const router = require('express').Router();
const mongoose = require('mongoose');
const Driver = require('../models/Driver');
const razorpay = require('../lib/razorpay');
const { rateCard } = require('../lib/pricing');
const { asyncRoute } = require('../lib/util');
const { ok } = require('../middleware/auth');

router.get('/', (req, res) => res.json({ service: 'OneCar API', status: 'ok', currency: 'INR' }));
router.get('/health', asyncRoute(async (req, res) => {
  const connected = mongoose.connection.readyState === 1;
  res.status(connected ? 200 : 503).json({ status: connected ? 'healthy' : 'degraded', service: 'OneCar API', database: connected ? 'connected' : 'disconnected', currency: 'INR' });
}));
router.get('/pricing/config', asyncRoute(async (req, res) => {
  const live = await Driver.aggregate([
    { $match: { status: 'approved', online: true, location_at: { $gt: new Date(Date.now() - 120000) } } },
    { $group: { _id: '$vehicle.category', n: { $sum: 1 } } }
  ]);
  ok(res, { currency: 'INR', vehicles: await rateCard(), online_payments: razorpay.enabled(), drivers_online: Object.fromEntries(live.map(x => [x._id, x.n])) });
}));
module.exports = router;
