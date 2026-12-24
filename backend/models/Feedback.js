const mongoose = require('mongoose');

const feedbackSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true, index: true },
  businessId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true, index: true },
  trainerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Owner', default: null },
  memberId: { type: mongoose.Schema.Types.ObjectId, ref: 'Member', default: null },
  tokenId: { type: mongoose.Schema.Types.ObjectId, ref: 'TrainerFeedbackLink', default: null },
  clientName: { type: String, required: true, trim: true, maxlength: 120 },
  phone: { type: String, trim: true, maxlength: 30, default: '' },
  rating: { type: Number, required: true, min: 1, max: 5 },
  serviceRating: { type: Number, min: 1, max: 5 },
  trainerRating: { type: Number, min: 1, max: 5 },
  message: { type: String, required: true, trim: true, maxlength: 3000 },
  suggestions: { type: String, trim: true, maxlength: 2000, default: '' },
  sourceIpHash: { type: String, default: '', select: false }
}, { timestamps: true, autoCreate: false, autoIndex: false });

feedbackSchema.index({ tenantId: 1, businessId: 1, createdAt: -1 });
feedbackSchema.index({ tenantId: 1, businessId: 1, clientName: 1 });
feedbackSchema.index({ tenantId: 1, businessId: 1, trainerId: 1, createdAt: -1 });
feedbackSchema.index({ tenantId: 1, businessId: 1, rating: 1, createdAt: -1 });
feedbackSchema.index({ tenantId: 1, businessId: 1, trainerId: 1, rating: 1, createdAt: -1 });
feedbackSchema.index(
  { tokenId: 1 },
  { unique: true, partialFilterExpression: { tokenId: { $type: 'objectId' } } }
);

module.exports = mongoose.model('Feedback', feedbackSchema);
