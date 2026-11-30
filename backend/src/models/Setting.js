const mongoose = require('mongoose');
const { CATEGORIES, DEFAULT_COMMISSION, DEFAULT_RATES } = require('../lib/fare');
const schema = new mongoose.Schema({ key: { type: String, unique: true, required: true }, value: mongoose.Schema.Types.Mixed }, { timestamps: true });
const Setting = mongoose.model('Setting', schema);

async function getCommissionPercent() {
  const row = await Setting.findOne({ key: 'commission_percent' }).lean();
  const v = Number(row?.value ?? DEFAULT_COMMISSION);
  return Number.isFinite(v) ? Math.min(50, Math.max(0, v)) : DEFAULT_COMMISSION;
}
async function setCommissionPercent(v) {
  await Setting.updateOne({ key: 'commission_percent' }, { $set: { value: v } }, { upsert: true });
}

/** Rates per category, always complete: stored values override the defaults. */
async function getRates() {
  const row = await Setting.findOne({ key: 'rates' }).lean();
  return Object.fromEntries(CATEGORIES.map(c => [c, { ...DEFAULT_RATES[c], ...(row?.value?.[c] || {}) }]));
}
async function setRates(rates) {
  await Setting.updateOne({ key: 'rates' }, { $set: { value: rates } }, { upsert: true });
}

/** Runs at every start-up. The one-time step moves an old 15% commission to the new 5% (safe on multiple instances). */
async function ensureDefaults() {
  const r = await Setting.updateOne({ key: 'commission_5_percent_applied' }, { $setOnInsert: { value: true } }, { upsert: true });
  if (r.upsertedCount) await setCommissionPercent(DEFAULT_COMMISSION);
}
module.exports = { Setting, getCommissionPercent, setCommissionPercent, getRates, setRates, ensureDefaults };
