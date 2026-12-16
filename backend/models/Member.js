const mongoose = require('mongoose');

const memberSchema = new mongoose.Schema(
    {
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

        fullName: {
            type: String,
            required: true,
            trim: true
        },

        phone: {
            type: String,
            required: true,
            trim: true
        },

        email: {
            type: String,
            trim: true,
            lowercase: true,
            default: ''
        },

        gender: {
            type: String,
            enum: ['Male', 'Female', 'Other'],
            default: 'Other'
        },

        dateOfBirth: {
            type: Date,
            default: null
        },

        address: {
            type: String,
            default: ''
        },

        emergencyContact: {
            type: String,
            default: ''
        },

        joiningDate: {
            type: Date,
            default: Date.now
        },

        status: {
            type: String,
            enum: ['Active', 'Inactive', 'On Hold'],
            default: 'Active'
        },

        assignedTrainerId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'TrainerStaff',
            default: null
        },

        additionalTrainerIds: {
            type: [{
              type: mongoose.Schema.Types.ObjectId,
              ref: 'TrainerStaff'
            }],
            default: []
        },

        deletedAt: {
            type: Date,
            default: null,
            select: false
        },

        deletionStatus: {
            type: String,
            enum: ['IN_PROGRESS', 'COMPLETED'],
            default: null,
            select: false
        },

        deletionInProgress: {
            type: Boolean,
            default: false,
            select: false
        },

        deletionProgress: {
            type: mongoose.Schema.Types.Mixed,
            default: null,
            select: false
        },

        notes: {
            type: String,
            default: ''
        },

        legacyMemberId: {
            type: String,
            default: '',
            trim: true
        },

        importBatchId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'MemberImportBatch',
            default: null
        },

        importedAt: {
            type: Date,
            default: null
        },

        importedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Owner',
            default: null
        },

        sourceEnquiryId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Enquiry',
            default: null
        },

        qrTokenHash: {
            type: String,
            default: null,
            select: false
        },

        createdBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Owner',
            required: true
        }
    },
    {
        timestamps: true
    }
);

// Same phone number can exist in different businesses,
// but should not be duplicated within the same business.
memberSchema.index(
    { tenantId: 1, phone: 1 },
    { unique: true }
);
memberSchema.index({ tenantId: 1, createdAt: -1 });
memberSchema.index({ tenantId: 1, status: 1, createdAt: -1 });
memberSchema.index({ tenantId: 1, assignedTrainerId: 1 });
memberSchema.index({ tenantId: 1, businessId: 1, deletedAt: 1, status: 1 });
memberSchema.index({ tenantId: 1, importBatchId: 1, deletedAt: 1 });
memberSchema.index(
    { tenantId: 1, sourceEnquiryId: 1 },
    { unique: true, partialFilterExpression: { sourceEnquiryId: { $type: 'objectId' } } }
);

module.exports = mongoose.model('Member', memberSchema);