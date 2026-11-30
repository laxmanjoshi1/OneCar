const mongoose = require('mongoose');
const jsonId = require('./plugins');
const { CATEGORIES } = require('../lib/fare');
const { Schema } = mongoose;

// awaiting_payment (online only) -> searching -> accepted -> arrived -> ongoing -> completed
// cancelled: by customer, admin   |   expired: nobody accepted in time
const STATUSES = ['awaiting_payment', 'searching', 'accepted', 'arrived', 'ongoing', 'completed', 'cancelled', 'expired'];

const schema = new Schema({
  booking_reference: { type: String, required: true, unique: true },
  customer: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
  customer_name: String, customer_phone: String, customer_email: String,

  vehicle_category: { type: String, enum: CATEGORIES, required: true },
  pickup_location: { type: String, required: true, maxlength: 255 },
  destination: { type: String, required: true, maxlength: 255 },
  pickup_lat: Number, pickup_lng: Number, destination_lat: Number, destination_lng: Number,
  distance_km: { type: Number, required: true },
  duration_minutes: { type: Number, required: true },
  pickup_at: { type: Date, required: true, index: true },   // "now" for instant rides
  ends_at: { type: Date, required: true },                  // pickup + duration + turnaround buffer
  ride_now: { type: Boolean, default: false },

  total_fare: { type: Number, required: true },
  currency: { type: String, default: 'INR' },
  payment_method: { type: String, enum: ['cash', 'online'], required: true },
  payment_status: { type: String, enum: ['pending_cash', 'pending', 'paid', 'failed', 'refund_due'], required: true },
  razorpay_order_id: String, razorpay_payment_id: String, paid_at: Date,

  status: { type: String, enum: STATUSES, default: 'searching', index: true },
  status_reason: String,
  cancelled_by: { type: String, enum: ['customer', 'admin'] },

  // Safety PIN: the customer reads it to the driver to start the ride. Never returned by normal queries.
  ride_pin: { type: String, select: false },
  pin_attempts: { type: Number, default: 0 },

  // Assigned when a driver accepts
  driver: { type: Schema.Types.ObjectId, ref: 'Driver', index: true },
  driver_name: String, driver_phone: String, vehicle_name: String, vehicle_registration: String,
  declined_by: [{ type: Schema.Types.ObjectId }],           // drivers who skipped / dropped this ride
  accepted_at: Date, arrived_at: Date, started_at: Date, completed_at: Date,

  // Commission: 'expected' once accepted, 'earned' once completed, 'void' if cancelled
  commission_status: { type: String, enum: ['none', 'expected', 'earned', 'void'], default: 'none' },
  commission_rate: Number, commission_amount: { type: Number, default: 0 }, driver_earning: { type: Number, default: 0 }
}, { timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' } });

schema.index({ vehicle_category: 1, status: 1, pickup_at: 1 });
schema.index({ driver: 1, status: 1, pickup_at: 1, ends_at: 1 });
schema.plugin(jsonId);
module.exports = mongoose.model('Booking', schema);
module.exports.STATUSES = STATUSES;
