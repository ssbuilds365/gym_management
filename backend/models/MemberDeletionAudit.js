const mongoose = require('mongoose');

const memberDeletionAuditSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      required: true
    },

    businessId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Business',
      default: null
    },

    deletedMemberId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true
    },

    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Owner',
      required: true
    },

    retainedPaymentCount: {
      type: Number,
      min: 0,
      required: true
    },

    retainedMembershipCount: {
      type: Number,
      min: 0,
      required: true
    },

    deletedAttendanceCount: {
      type: Number,
      min: 0,
      required: true
    },

    deletedBiometricEnrollmentCount: {
      type: Number,
      min: 0,
      required: true
    },

    revokedBiometricCredentialCount: {
      type: Number,
      min: 0,
      default: 0,
      required: true
    },

    deletedMembershipCount: {
      type: Number,
      min: 0,
      required: true
    },

    deletedTrainerAssignmentCount: {
      type: Number,
      min: 0,
      default: 0
    },

    deletedTrainerSessionCount: {
      type: Number,
      min: 0,
      default: 0
    },

    deletedTrainerScheduleCount: {
      type: Number,
      min: 0,
      default: 0
    },

    deletedFeedbackCount: {
      type: Number,
      min: 0,
      default: 0
    },

    deletedFeedbackLinkCount: {
      type: Number,
      min: 0,
      default: 0
    },

    deletedEnquiryCount: {
      type: Number,
      min: 0,
      default: 0
    },

    scrubbedImportReportCount: {
      type: Number,
      min: 0,
      default: 0
    },

    scrubbedCampaignRecipientCount: {
      type: Number,
      min: 0,
      default: 0
    },

    retainedTrainerPaymentCount: {
      type: Number,
      min: 0,
      default: 0
    },

    retainedTrainerPackageCount: {
      type: Number,
      min: 0,
      default: 0
    },

    retainedTrainerDueCount: {
      type: Number,
      min: 0,
      default: 0
    },

    status: {
      type: String,
      enum: ['IN_PROGRESS', 'COMPLETED'],
      default: 'COMPLETED'
    }
  },
  { timestamps: true }
);

memberDeletionAuditSchema.index(
  { tenantId: 1, deletedMemberId: 1 },
  { unique: true }
);

module.exports = mongoose.model(
  'MemberDeletionAudit',
  memberDeletionAuditSchema
);
