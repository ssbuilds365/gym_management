const mongoose = require('mongoose');

const feedbackSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true, index: true },
  businessId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true, index: true },
  clientName: { type: String, required: true, trim: true, maxlength: 120 },
  phone: { type: String, trim: true, maxlength: 30, default: '' },
  rating: { type: Number, required: true, min: 1, max: 5 },
  message: { type: String, required: true, trim: true, maxlength: 3000 },
  sourceIpHash: { type: String, default: '', select: false }
}, { timestamps: true });

feedbackSchema.index({ tenantId: 1, businessId: 1, createdAt: -1 });
feedbackSchema.index({ tenantId: 1, businessId: 1, clientName: 1 });

module.exports = mongoose.model('Feedback', feedbackSchema);
