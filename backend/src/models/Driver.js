const mongoose = require('mongoose');
const jsonId = require('./plugins');
const { CATEGORIES } = require('../lib/fare');
const FUELS = ['Petrol', 'Diesel', 'CNG', 'Electric', 'Hybrid'];

// A driver owns one vehicle. Drivers register themselves; an admin must approve them before the first login.
const schema = new mongoose.Schema({
  full_name: { type: String, required: true, trim: true, maxlength: 120 },
  phone: { type: String, required: true, unique: true },                  // canonical +91XXXXXXXXXX
  password_hash: { type: String, select: false },
  license_number: { type: String, uppercase: true, trim: true, maxlength: 20 },
  city: { type: String, trim: true, maxlength: 80 },
  notes: { type: String, trim: true, maxlength: 500 },

  status: { type: String, enum: ['pending', 'approved', 'rejected', 'suspended'], default: 'pending', index: true },
  status_reason: String,                                                   // shown to the driver on reject / suspend
  decided_at: Date, decided_by: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' },

  vehicle: {
    name: { type: String, trim: true, maxlength: 80 },
    category: { type: String, enum: CATEGORIES },
    registration_number: { type: String, uppercase: true, trim: true },
    fuel_type: { type: String, enum: FUELS, default: 'Petrol' },
    seats: { type: Number, min: 1, max: 8, default: 4 }
  },

  online: { type: Boolean, default: false, index: true },
  lat: Number, lng: Number, heading: Number, accuracy: Number, location_at: Date   // live location, updated by the driver portal
}, { timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' } });
schema.index({ 'vehicle.registration_number': 1 }, { unique: true, partialFilterExpression: { 'vehicle.registration_number': { $type: 'string' } } });
schema.plugin(jsonId);
module.exports = mongoose.model('Driver', schema);
module.exports.FUELS = FUELS;
