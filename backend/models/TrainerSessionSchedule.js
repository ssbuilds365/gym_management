const mongoose = require('mongoose');

const trainerSessionScheduleSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true, index: true },
  businessId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true, index: true },
  ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Owner', required: true, index: true },
  memberId: { type: mongoose.Schema.Types.ObjectId, ref: 'Member', required: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 120 },
  startDate: { type: String, required: true },
  endDate: { type: String, default: '' },
  startTime: { type: String, required: true },
  endTime: { type: String, required: true },
  repeat: {
    type: String,
    enum: ['daily', 'weekly', 'custom'],
    required: true,
    default: 'weekly'
  },
  weekdays: { type: [Number], default: [] },
  timezone: { type: String, required: true },
  notes: { type: String, trim: true, maxlength: 2000, default: '' },
  status: { type: String, enum: ['Active', 'Paused', 'Deleted'], default: 'Active', index: true }
}, { timestamps: true });

trainerSessionScheduleSchema.index({ tenantId: 1, businessId: 1, ownerId: 1, status: 1, startDate: 1 });
trainerSessionScheduleSchema.index({ tenantId: 1, businessId: 1, ownerId: 1, memberId: 1, status: 1, startDate: 1, endDate: 1 });

module.exports = mongoose.model('TrainerSessionSchedule', trainerSessionScheduleSchema);
