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

feedbackSettingsSchema.index(
  { tenantId: 1, businessId: 1, scopeType: 1, scopeId: 1 },
  { name: 'feedback_settings_account_scope_unique', unique: true }
);

module.exports = mongoose.model('FeedbackSettings', feedbackSettingsSchema);
