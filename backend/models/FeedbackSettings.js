const mongoose = require('mongoose');

const feedbackSettingsSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true, index: true },
  businessId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true },
  scopeType: { type: String, enum: ['business', 'trainer'], required: true },
  scopeId: { type: mongoose.Schema.Types.ObjectId, required: true },
  tokenHash: { type: String, required: true, unique: true },
  publicToken: { type: String, required: true, select: false },
  active: { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Owner', required: true }
}, { timestamps: true });

// The scope migration owns this index so Mongoose won't recreate a compatible
// existing index under a different name during application startup.

module.exports = mongoose.model('FeedbackSettings', feedbackSettingsSchema);
