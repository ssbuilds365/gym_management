const mongoose = require('mongoose');

const trashItemSchema = new mongoose.Schema({
  tenantId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Business',
    required: true
  },
  businessId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Business',
    required: true
  },
  trainerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Owner',
    default: null
  },
  originalModel: {
    type: String,
    enum: [
      'Member',
      'Expense',
      'Enquiry',
      'MembershipPlan',
      'TrainerStaff',
      'TrainerSession',
      'TrainerSessionSchedule',
      'PersonalNote',
      'Feedback'
    ],
    required: true
  },
  originalId: {
    type: mongoose.Schema.Types.ObjectId,
    required: true
  },
  recordName: {
    type: String,
    required: true,
    maxlength: 160
  },
  deletedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Owner',
    required: true
  },
  deletedByName: {
    type: String,
    default: '',
    maxlength: 120
  },
  deletedRole: {
    type: String,
    enum: ['Gym Owner', 'Personal Trainer'],
    required: true
  },
  deletedAt: {
    type: Date,
    default: Date.now
  },
  restoreMode: {
    type: String,
    enum: ['none', 'soft', 'snapshot'],
    required: true
  },
  snapshot: {
    type: mongoose.Schema.Types.Mixed,
    default: null,
    select: false
  },
  restoreData: {
    type: mongoose.Schema.Types.Mixed,
    default: null,
    select: false
  },
  permanentDeleteAllowed: {
    type: Boolean,
    default: false
  },
  permanentDeleteRestriction: {
    type: String,
    default: '',
    maxlength: 300
  },
  reason: {
    type: String,
    default: '',
    maxlength: 500
  }
}, { timestamps: true, versionKey: false });

trashItemSchema.index({ tenantId: 1, businessId: 1, deletedAt: -1, _id: -1 });
trashItemSchema.index({ tenantId: 1, businessId: 1, trainerId: 1, deletedAt: -1, _id: -1 });
trashItemSchema.index(
  { tenantId: 1, businessId: 1, originalModel: 1, originalId: 1 },
  { unique: true, name: 'trash_original_record_unique' }
);

module.exports = mongoose.model('TrashItem', trashItemSchema);
