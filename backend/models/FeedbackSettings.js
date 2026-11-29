const mongoose = require('mongoose');

const feedbackSettingsSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true, index: true },
  businessId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true, unique: true },
  tokenHash: { type: String, required: true, unique: true },
  publicToken: { type: String, required: true, select: false },
  active: { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Owner', required: true }
}, { timestamps: true });

feedbackSettingsSchema.index({ tenantId: 1, businessId: 1 });

module.exports = mongoose.model('FeedbackSettings', feedbackSettingsSchema);
