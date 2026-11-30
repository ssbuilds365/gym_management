const mongoose = require('mongoose');

const trainerMonthlyDueSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true },
  businessId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true },
  trainerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Owner', required: true },
  memberId: { type: mongoose.Schema.Types.ObjectId, ref: 'Member', required: true },
  packageId: { type: mongoose.Schema.Types.ObjectId, ref: 'TrainerPTPackage', required: true },
  billingMonth: { type: Number, required: true, min: 1, max: 12 },
  billingYear: { type: Number, required: true },
  dueDate: { type: Date, required: true },
  agreedFeeMinor: { type: Number, required: true, min: 0 },
  confirmedPaidMinor: { type: Number, required: true, min: 0, default: 0 },
  remainingMinor: { type: Number, required: true, min: 0, default: 0 },
  status: {
    type: String,
    enum: ['UNPAID', 'PARTIALLY PAID', 'PAID', 'OVERDUE', 'WAIVED'],
    default: 'UNPAID'
  },
  waivedAt: { type: Date, default: null },
  waivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Owner', default: null }
}, { timestamps: true });

trainerMonthlyDueSchema.index(
  { tenantId: 1, businessId: 1, memberId: 1, packageId: 1, billingYear: 1, billingMonth: 1 },
  { unique: true, name: 'unique_trainer_monthly_due' }
);
trainerMonthlyDueSchema.index({ tenantId: 1, businessId: 1, status: 1, dueDate: 1 });
trainerMonthlyDueSchema.index({ tenantId: 1, businessId: 1, memberId: 1, dueDate: 1 });

module.exports = mongoose.model('TrainerMonthlyDue', trainerMonthlyDueSchema);
