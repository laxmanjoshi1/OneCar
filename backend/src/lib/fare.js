const CATEGORIES = ['Comfort Sedan', 'Premium SUV', 'Executive Class'];
const BUFFER_MINUTES = 30;      // turnaround time between two rides of the same driver
const DEFAULT_COMMISSION = 5;   // platform commission, percent of each fare
const DEFAULT_RATES = {         // starting prices; the admin edits them in Admin → Earnings
  'Comfort Sedan': { base_fare: 100, per_km: 40, seats: 3 },
  'Premium SUV': { base_fare: 180, per_km: 58, seats: 5 },
  'Executive Class': { base_fare: 300, per_km: 80, seats: 3 }
};

/** Fare in whole rupees, always rounded up. `rule` has base_fare and per_km. */
function calcFare(rule, km) {
  return Math.ceil(Number(rule.base_fare) + Number(rule.per_km) * Number(km));
}

/** Platform commission and driver share for a fare. `percent` is e.g. 5 for 5%. */
function splitFare(fare, percent) {
  const p = Math.min(50, Math.max(0, Number(percent) || 0));
  const commission = Math.round(fare * p) / 100;
  return { commission_rate: p, commission_amount: commission, driver_earning: Math.round((fare - commission) * 100) / 100 };
}

const endsAt = (pickupAt, durationMinutes) => new Date(pickupAt.getTime() + (Number(durationMinutes) + BUFFER_MINUTES) * 60000);

/** Great-circle distance in km. */
function haversineKm(lat1, lng1, lat2, lng2) {
  const r = Math.PI / 180, dLat = (lat2 - lat1) * r, dLng = (lng2 - lng1) * r;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

module.exports = { CATEGORIES, BUFFER_MINUTES, DEFAULT_COMMISSION, DEFAULT_RATES, calcFare, splitFare, endsAt, haversineKm };
