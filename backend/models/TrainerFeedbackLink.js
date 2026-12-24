const mongoose = require('mongoose');

const trainerFeedbackLinkSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true },
  businessId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true },
  trainerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Owner', required: true },
  memberId: { type: mongoose.Schema.Types.ObjectId, ref: 'Member', required: true },
  tokenHash: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true },
  active: { type: Boolean, default: true },
  usedAt: { type: Date, default: null },
  revokedAt: { type: Date, default: null },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Owner', required: true }
}, { timestamps: true, autoCreate: false, autoIndex: false });

trainerFeedbackLinkSchema.index({ tenantId: 1, businessId: 1, memberId: 1, createdAt: -1 });
trainerFeedbackLinkSchema.index({ expiresAt: 1, active: 1 });

module.exports = mongoose.model('TrainerFeedbackLink', trainerFeedbackLinkSchema);
