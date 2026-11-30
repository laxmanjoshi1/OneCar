const { calcFare } = require('./fare');
const { getRates } = require('../models/Setting');

/** Server-side fare quote. The price per category is set by the admin (Admin → Earnings). */
async function quoteFor(category, km) {
  const rule = (await getRates())[category];
  return { fare: calcFare(rule, km), rule };
}

/** Rate card shown on the website: { category: { base, perKm, multiplier, seats } }. */
async function rateCard() {
  const rates = await getRates();
  return Object.fromEntries(Object.entries(rates).map(([cat, r]) => [cat, { base: r.base_fare, perKm: r.per_km, multiplier: 1, seats: r.seats }]));
}
module.exports = { quoteFor, rateCard };
