const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { calcFare, splitFare, endsAt, haversineKm, DEFAULT_COMMISSION } = require('../src/lib/fare');
const { normalizeIndianPhone, normalizeRegistration, parseIST, makePin, startOfDayIST } = require('../src/lib/util');
const { verifySignature } = require('../src/lib/razorpay');

test('fare: base + per km, rounded up to whole rupees', () => {
  const rule = { base_fare: 100, per_km: 40 };
  assert.equal(calcFare(rule, 10.2), 508);   // 100 + 408
  assert.equal(calcFare(rule, 10), 500);
});
test('commission is 5% by default', () => {
  assert.equal(DEFAULT_COMMISSION, 5);
  assert.deepEqual(splitFare(1000, DEFAULT_COMMISSION), { commission_rate: 5, commission_amount: 50, driver_earning: 950 });
  assert.equal(splitFare(999, 5).commission_amount, 49.95);
  assert.equal(splitFare(1000, 90).commission_rate, 50);   // capped
  assert.equal(splitFare(1000, -5).commission_amount, 0);
});
test('ends_at includes turnaround buffer', () => {
  const s = new Date('2026-11-01T10:00:00Z');
  assert.equal(endsAt(s, 30).toISOString(), '2026-11-01T11:00:00.000Z');
});
test('distance between two points', () => {
  const km = haversineKm(19.06, 72.836, 18.922, 72.8347);   // Bandra -> Gateway of India
  assert.ok(km > 14 && km < 17, `got ${km}`);
  assert.equal(haversineKm(19, 72, 19, 72), 0);
});
test('ride PIN is always 4 digits', () => {
  for (let i = 0; i < 500; i++) assert.match(makePin(), /^[1-9]\d{3}$/);
});
test('start of day in IST', () => {
  assert.equal(startOfDayIST(Date.parse('2026-11-01T20:00:00Z')).toISOString(), '2026-11-01T18:30:00.000Z');   // 01:30 IST on 2 Nov -> midnight IST 2 Nov
});
test('indian phone numbers', () => {
  for (const ok of ['9876543210', '+91 98765 43210', '09876543210', '91-9876543210', '(98765) 43210']) assert.equal(normalizeIndianPhone(ok), '+919876543210');
  for (const bad of ['1234567890', '98765', '+1 415 555 0100', 'abcdefghij', '', null]) assert.equal(normalizeIndianPhone(bad), null);
});
test('indian registration numbers', () => {
  assert.equal(normalizeRegistration('mh 02 ab 1234'), 'MH02AB1234');
  assert.equal(normalizeRegistration('DL1CAB1234'), 'DL1CAB1234');
  assert.equal(normalizeRegistration('22BH1234AA'), '22BH1234AA');
  assert.equal(normalizeRegistration('XYZ'), null);
  assert.equal(normalizeRegistration(''), '');
});
test('IST parsing', () => {
  assert.equal(parseIST('2026-11-01', '10:00').toISOString(), '2026-11-01T04:30:00.000Z');
  assert.equal(parseIST('2026-02-31', '10:00'), null);
  assert.equal(parseIST('bad', '10:00'), null);
  assert.equal(parseIST('2026-11-01', '25:00'), null);
});
test('razorpay signature verification', () => {
  const sig = crypto.createHmac('sha256', 's3cret').update('order_1|pay_1').digest('hex');
  assert.equal(verifySignature('order_1', 'pay_1', sig, 's3cret'), true);
  assert.equal(verifySignature('order_1', 'pay_2', sig, 's3cret'), false);
  assert.equal(verifySignature('order_1', 'pay_1', 'x', 's3cret'), false);
  assert.equal(verifySignature('order_1', 'pay_1', sig, ''), false);
});

test('mobile token: Bearer header becomes the session cookie, token has express-session format', () => {
  const { bearerAsCookie, tokenFor, sign } = require('../src/lib/mobileAuth');
  const tok = tokenFor({ sessionID: 'abc123' });
  assert.match(tok, /^s%3Aabc123\.[A-Za-z0-9+/%]+$/);
  assert.equal(decodeURIComponent(tok), 's:' + sign('abc123'));
  const req = { headers: { authorization: 'Bearer ' + tok } };
  let called = false; bearerAsCookie(req, {}, () => { called = true; });
  assert.ok(called); assert.equal(req.headers.cookie, 'onecar.sid=' + tok);
  const plain = { headers: {} }; bearerAsCookie(plain, {}, () => {}); assert.equal(plain.headers.cookie, undefined);
  assert.equal(tokenFor({}), null);
});
