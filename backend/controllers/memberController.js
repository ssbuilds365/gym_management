const Member = require('../models/Member');
const MemberMembership = require('../models/MemberMembership');
const Attendance = require('../models/Attendance');
const Payment = require('../models/Payment');
const BiometricEnrollment = require('../models/BiometricEnrollment');
const BiometricCredential = require('../models/BiometricCredential');
const MemberDeletionAudit = require('../models/MemberDeletionAudit');
const Enquiry = require('../models/Enquiry');
const Feedback = require('../models/Feedback');
const MemberImportBatch = require('../models/MemberImportBatch');
const TrainerAssignment = require('../models/TrainerAssignment');
const TrainerFeedbackLink = require('../models/TrainerFeedbackLink');
const TrainerSession = require('../models/TrainerSession');
const TrainerSessionSchedule = require('../models/TrainerSessionSchedule');
const TrainerPTPackage = require('../models/TrainerPTPackage');
const TrainerPTPayment = require('../models/TrainerPTPayment');
const TrainerMonthlyDue = require('../models/TrainerMonthlyDue');
const Business = require('../models/Business');
const TrashItem = require('../models/TrashItem');
const mongoose = require('mongoose');
const crypto = require('crypto');
const {
  ensureGymLock,
  incrementGymLock
} = require('../services/biometricIdentity');
const { parseMemberDateRange } = require('../utils/memberDateRange');
const { toMinorUnits } = require('../utils/currency');
const { createTrashRecord } = require('../services/trashService');
// Add New Member
exports.createMember = async (req, res) => {
  try {
    const {
      fullName,
      phone,
      email,
      gender,
      dateOfBirth,
      address,
      emergencyContact,
      joiningDate,
      notes,
      agreedTrainingFee,
      trainingPlanName,
      planDuration,
      planStartDate,
      planExpiryDate
      , billingMonth,
      billingYear
    } = req.body;

    // Required field validation
    if (!fullName || !phone) {
      return res.status(400).json({
        success: false,
        message: 'Member name and phone number are required'
      });
    }

    // Normalize phone number
    const cleanPhone = String(phone).trim();

    // Check duplicate phone within the logged-in business
    const existingMember = await Member.findOne({
      tenantId: req.tenantId,
      phone: cleanPhone,
      deletedAt: null
    });

    if (existingMember) {
      return res.status(409).json({
        success: false,
        message: 'This phone number is already registered'
      });
    }

    const business = mongoose.Types.ObjectId.isValid(String(req.tenantId))
      ? await Business.findById(req.tenantId).select('businessType timeZone').lean()
      : null;
    let member;
    if (business?.businessType === 'Personal Trainer') {
      const feeMinor = toMinorUnits(agreedTrainingFee);
      const validStart = /^\d{4}-\d{2}-\d{2}$/.test(String(planStartDate || ''));
      const validEnd = /^\d{4}-\d{2}-\d{2}$/.test(String(planExpiryDate || ''));
      if (feeMinor === null || feeMinor < 0 || !validStart || !validEnd) {
        return res.status(400).json({
          success: false,
          message: 'Enter a valid agreed training fee and plan date range'
        });
      }
      const start = new Date(`${planStartDate}T00:00:00.000Z`);
      const end = new Date(`${planExpiryDate}T00:00:00.000Z`);
      if (end < start) {
        return res.status(400).json({ success: false, message: 'Plan expiry date must be on or after the start date' });
      }
      const parsedBillingMonth = Number(billingMonth);
      const parsedBillingYear = Number(billingYear);
      const dueMonth = Number.isInteger(parsedBillingMonth) && parsedBillingMonth >= 1 && parsedBillingMonth <= 12
        ? parsedBillingMonth
        : start.getUTCMonth() + 1;
      const dueYear = Number.isInteger(parsedBillingYear) && parsedBillingYear >= 2020
        ? parsedBillingYear
        : start.getUTCFullYear();
      const packageType = ['Monthly', 'Quarterly', 'Half-Yearly', 'Yearly', 'One-Time Package', 'Custom Duration'].includes(planDuration)
        ? planDuration
        : 'Custom Duration';
      const session = await mongoose.startSession();
      try {
        await session.withTransaction(async () => {
          const [createdMember] = await Member.create([{
            tenantId: req.tenantId,
            businessId: req.owner.businessId,
            fullName: fullName.trim(),
            phone: cleanPhone,
            email,
            gender,
            dateOfBirth: dateOfBirth || null,
            address,
            emergencyContact,
            joiningDate: joiningDate || Date.now(),
            notes,
            createdBy: req.owner._id
          }], { session });
          member = createdMember;
          let ptPackage = await TrainerPTPackage.findOne({
            tenantId: req.tenantId,
            businessId: req.owner.businessId,
            memberId: member._id,
            startDate: start,
            endDate: end,
            totalFeeMinor: feeMinor
          }).session(session);
          if (!ptPackage) {
            [ptPackage] = await TrainerPTPackage.create([{
              tenantId: req.tenantId,
              businessId: req.owner.businessId,
              memberId: member._id,
              trainerId: null,
              packageName: String(trainingPlanName || 'Personal Training').trim().slice(0, 120),
              packageType,
              startDate: start,
              endDate: end,
              totalFeeMinor: feeMinor,
              collectedAmountMinor: 0,
              paymentFrequency: packageType === 'Monthly' ? 'Monthly' : 'One-Time',
              status: end < new Date() ? 'Expired' : 'Active',
              createdBy: req.owner._id
            }], { session });
          }
          await TrainerMonthlyDue.updateOne({
            tenantId: req.tenantId,
            businessId: req.owner.businessId,
            memberId: member._id,
            packageId: ptPackage._id,
            billingMonth: dueMonth,
            billingYear: dueYear
          }, {
            $setOnInsert: {
              tenantId: req.tenantId,
              businessId: req.owner.businessId,
              trainerId: req.owner._id,
              memberId: member._id,
              packageId: ptPackage._id,
              billingMonth: dueMonth,
              billingYear: dueYear,
              dueDate: end,
              agreedFeeMinor: feeMinor,
              confirmedPaidMinor: 0,
              remainingMinor: feeMinor,
              status: 'UNPAID'
            }
          }, { upsert: true, session });
        });
      } finally {
        await session.endSession();
      }
    } else {
      member = await Member.create({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        fullName: fullName.trim(),
        phone: cleanPhone,
        email,
        gender,
        dateOfBirth: dateOfBirth || null,
        address,
        emergencyContact,
        joiningDate: joiningDate || Date.now(),
        notes,
        createdBy: req.owner._id
      });
    }

    return res.status(201).json({
      success: true,
      message: 'Member registered successfully',
      member
    });

  } catch (error) {
    console.error('Create Member Error:', error);

    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'This phone number is already registered'
      });
    }

    return res.status(500).json({
      success: false,
      message: 'Unable to register member'
    });
  }
};

// Get All Members with Search, Filter and Pagination

// Get All Members with Membership Details, Search, Filter and Pagination
exports.getAllMembers = async (req, res) => {
  try {
    const {
      search = '',
      status = '',
      from,
      to,
      page = 1,
      limit = 10
    } = req.query;

    const currentPage = Math.max(1, parseInt(page, 10) || 1);

    const pageLimit = Math.min(
      100,
      Math.max(1, parseInt(limit, 10) || 10)
    );

    const skip = (currentPage - 1) * pageLimit;

    // Tenant filter
    const filter = {
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      deletedAt: null
    };

    const dateRange = parseMemberDateRange(from, to);
    if (dateRange.error) {
      return res.status(400).json({
        success: false,
        message: dateRange.error
      });
    }
    if (dateRange.range) {
      filter.joiningDate = dateRange.range;
    }

    // Search by name, phone, legacy member ID, or exact MongoDB member ID.
    if (search.trim()) {
      const normalizedSearch = search.trim();
      const safeSearch = normalizedSearch.replace(
        /[.*+?^${}()|[\]\\]/g,
        '\\$&'
      );

      filter.$or = [
        { fullName: { $regex: safeSearch, $options: 'i' } },
        { phone: { $regex: safeSearch, $options: 'i' } },
        { legacyMemberId: { $regex: safeSearch, $options: 'i' } }
      ];
      if (/^[a-f\d]{24}$/i.test(normalizedSearch)) {
        filter.$or.push({ _id: normalizedSearch });
      }
    }

    // Member status filter
    if (status && ['Active', 'Inactive', 'On Hold'].includes(status)) {
      filter.status = status;
    }

    // Fetch members and total count
    const [members, totalMembers] = await Promise.all([
      Member.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(pageLimit)
        .lean(),

      Member.countDocuments(filter)
    ]);

    // Fetch latest membership for each member
    const memberIds = members.map(member => member._id);
    const business = mongoose.Types.ObjectId.isValid(String(req.tenantId))
      ? await Business.findById(req.tenantId).select('businessType').lean()
      : null;

    const memberships = await MemberMembership.find({
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      memberId: { $in: memberIds }
    })
      .populate('planId', 'planName duration durationType price')
      .sort({ createdAt: -1 })
      .lean();

    const membershipIds = memberships.map(membership => membership._id);
    const paymentTotals = membershipIds.length
      ? await Payment.aggregate([
          {
            $match: {
              tenantId: req.tenantId,
              businessId: req.owner.businessId,
              membershipId: { $in: membershipIds },
              status: 'Success'
            }
          },
          {
            $group: {
              _id: '$membershipId',
              paidAmount: { $sum: '$amount' }
            }
          }
        ])
      : [];
    const paidByMembership = new Map(
      paymentTotals.map(item => [String(item._id), item.paidAmount])
    );

    // Attach latest membership to each member
    const membershipMap = new Map();

    memberships.forEach(membership => {
      const memberId = membership.memberId.toString();

      if (!membershipMap.has(memberId)) {
        const paidAmount = Number(paidByMembership.get(String(membership._id)) || 0);
        membershipMap.set(memberId, {
          ...membership,
          paidAmount,
          paymentStatus: paidAmount >= Number(membership.planPrice)
            ? 'Paid'
            : paidAmount > 0
              ? 'Partial'
              : 'Pending'
        });
      }
    });

    let membersWithMembership;
    if (business?.businessType === 'Personal Trainer') {
      const [ptPackages, ptPayments] = await Promise.all([
        TrainerPTPackage.find({
          tenantId: req.tenantId,
          businessId: req.owner.businessId,
          memberId: { $in: memberIds }
        }).sort({ startDate: -1, createdAt: -1 }).lean(),
        TrainerPTPayment.find({
          tenantId: req.tenantId,
          businessId: req.owner.businessId,
          memberId: { $in: memberIds },
          status: 'Success'
        }).lean()
      ]);
      const paidByPackage = new Map();
      for (const payment of ptPayments) {
        const key = String(payment.packageId);
        paidByPackage.set(key, (paidByPackage.get(key) || 0) + payment.amountMinor);
      }
      const ptMap = new Map();
      for (const pkg of ptPackages) {
        const memberId = String(pkg.memberId);
        if (ptMap.has(memberId)) continue;
        const paidMinor = paidByPackage.get(String(pkg._id)) || 0;
        ptMap.set(memberId, {
          planId: { planName: pkg.packageName, duration: pkg.packageType, durationType: '' },
          planName: pkg.packageName,
          planPrice: pkg.totalFeeMinor / 100,
          startDate: pkg.startDate,
          endDate: pkg.endDate,
          status: pkg.status,
          paidAmount: paidMinor / 100,
          paymentStatus: paidMinor >= pkg.totalFeeMinor ? 'Paid' : paidMinor > 0 ? 'Partial' : 'Pending'
        });
      }
      membersWithMembership = members.map(member => ({
        ...member,
        membership: ptMap.get(member._id.toString()) || null
      }));
    } else {
      membersWithMembership = members.map(member => ({
        ...member,
        membership: membershipMap.get(member._id.toString()) || null
      }));
    }

    return res.status(200).json({
      success: true,
      message: 'Members fetched successfully',
      members: membersWithMembership,
      pagination: {
        totalMembers,
        currentPage,
        totalPages: Math.ceil(totalMembers / pageLimit),
        pageLimit,
        hasNextPage: currentPage * pageLimit < totalMembers,
        hasPrevPage: currentPage > 1
      }
    });

  } catch (error) {
    console.error('Get Members Error:', error);

    return res.status(500).json({
      success: false,
      message: 'Unable to fetch members'
    });
  }
};


// Update Member
exports.updateMember = async (req, res) => {
  try {
    const { id } = req.params;

    const allowedFields = [
      'fullName',
      'phone',
      'email',
      'gender',
      'dateOfBirth',
      'address',
      'emergencyContact',
      'joiningDate',
      'status',
      'notes'
    ];

    const updates = {};

    allowedFields.forEach((field) => {
      if (Object.prototype.hasOwnProperty.call(req.body, field)) {
        updates[field] = req.body[field];
      }
    });

    if (updates.fullName !== undefined) {
      updates.fullName = String(updates.fullName).trim();

      if (!updates.fullName) {
        return res.status(400).json({
          success: false,
          message: 'Member name cannot be empty'
        });
      }
    }

    if (updates.phone !== undefined) {
      updates.phone = String(updates.phone).trim();

      if (!updates.phone) {
        return res.status(400).json({
          success: false,
          message: 'Phone number cannot be empty'
        });
      }
    }

    if (updates.gender !== undefined &&
        !['Male', 'Female', 'Other'].includes(updates.gender)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid gender'
      });
    }

    if (updates.status !== undefined &&
        !['Active', 'Inactive', 'On Hold'].includes(updates.status)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid member status'
      });
    }

    if (updates.email !== undefined) {
      updates.email = String(updates.email).trim().toLowerCase();
    }

    const member = await Member.findOneAndUpdate(
      {
        _id: id,
        tenantId: req.tenantId,
        deletedAt: null
      },
      { $set: updates },
      {
        returnDocument: 'after',
        runValidators: true
      }
    );

    if (!member) {
      return res.status(404).json({
        success: false,
        message: 'Member not found'
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Member updated successfully',
      member
    });

  } catch (error) {
    console.error('Update Member Error:', error);

    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'This phone number is already registered'
      });
    }

    if (error.name === 'CastError') {
      return res.status(400).json({
        success: false,
        message: 'Invalid member ID'
      });
    }

    return res.status(500).json({
      success: false,
      message: 'Unable to update member'
    });
  }
};

const saveMemberProgress = async (member, session) => member.save(session ? { session } : undefined);

const executeDeletionStage = async ({
  member,
  session,
  key,
  model,
  filter,
  operation = 'deleteMany',
  update,
  operationOptions = {}
}) => {
  const countQuery = model.countDocuments(filter, session ? { session } : {});
  const count = await (session && typeof countQuery.session === 'function'
    ? countQuery.session(session)
    : countQuery);

  if (session) {
    const options = { ...operationOptions, session };
    const result = operation === 'deleteMany'
      ? await model[operation](filter, options)
      : await model[operation](filter, update, options);
    return result.deletedCount ?? result.matchedCount ?? result.modifiedCount ?? count;
  }

  const progress = member.deletionProgress || {
    completedStages: [],
    pendingStage: '',
    pendingCount: 0,
    counts: {},
    retained: null
  };
  if (progress.completedStages.includes(key)) return progress.counts[key] || 0;
  if (progress.pendingStage !== key) {
    progress.pendingStage = key;
    progress.pendingCount = count;
    member.deletionProgress = progress;
    await saveMemberProgress(member);
  }

  const options = { ...operationOptions };
  if (operation === 'deleteMany') {
    await model[operation](filter, options);
  } else {
    await model[operation](filter, update, options);
  }
  progress.counts[key] = (progress.counts[key] || 0) + progress.pendingCount;
  progress.completedStages.push(key);
  progress.pendingStage = '';
  progress.pendingCount = 0;
  member.deletionProgress = progress;
  await saveMemberProgress(member);
  return progress.counts[key];
};

const ensureMemberTrashRecord = async (req, member, session) => {
  const existingQuery = TrashItem.findOne({
    tenantId: req.tenantId,
    businessId: member.businessId,
    originalModel: 'Member',
    originalId: member._id
  });
  const existing = await (session ? existingQuery.session(session) : existingQuery);
  if (existing) {
    existing.recordName = 'Deleted member';
    existing.snapshot = null;
    existing.restoreData = null;
    existing.permanentDeleteAllowed = false;
    existing.permanentDeleteRestriction = 'Member deletion retains financial and audit records and cannot be restored.';
    await existing.save(session ? { session } : undefined);
    return existing;
  }
  return createTrashRecord({
    req,
    modelName: 'Member',
    record: member,
    recordName: 'Deleted member',
    restoreMode: 'none',
    permanentDeleteAllowed: false,
    permanentDeleteRestriction: 'Member deletion retains financial and audit records and cannot be restored.',
    reason: req.body?.reason,
    session
  });
};

const prepareFinancialRetention = async (req, member, session) => {
  const progress = member.deletionProgress || {
    completedStages: [],
    pendingStage: '',
    pendingCount: 0,
    counts: {},
    retained: null
  };
  if (!session && progress.retained) return progress.retained;
  const paymentsQuery = Payment.find({
    tenantId: req.tenantId,
    businessId: member.businessId,
    memberId: member._id
  }).select('membershipId');
  const membershipsQuery = MemberMembership.find({
    tenantId: req.tenantId,
    businessId: member.businessId,
    memberId: member._id
  }).select('_id paidAmount');
  const payments = await (session ? paymentsQuery.session(session).lean() : paymentsQuery.lean());
  const memberships = await (session ? membershipsQuery.session(session).lean() : membershipsQuery.lean());
  const membershipIds = new Set(memberships.map(record => String(record._id)));
  const retainedMembershipIds = new Set(
    payments.map(payment => String(payment.membershipId || '')).filter(id => id && membershipIds.has(id))
  );
  memberships.forEach(record => {
    if (Number(record.paidAmount || 0) > 0) retainedMembershipIds.add(String(record._id));
  });
  const countScoped = (model, filter) =>
    model.countDocuments(filter, session ? { session } : {});
  const retained = {
    paymentCount: payments.length,
    membershipCount: retainedMembershipIds.size,
    membershipIds: [...retainedMembershipIds],
    trainerPaymentCount: await countScoped(TrainerPTPayment, {
      tenantId: req.tenantId,
      businessId: member.businessId,
      memberId: member._id
    }),
    trainerPackageCount: await countScoped(TrainerPTPackage, {
      tenantId: req.tenantId,
      businessId: member.businessId,
      memberId: member._id
    }),
    trainerDueCount: await countScoped(TrainerMonthlyDue, {
      tenantId: req.tenantId,
      businessId: member.businessId,
      memberId: member._id
    })
  };
  if (!session) {
    member.deletionProgress = { ...progress, retained };
    await saveMemberProgress(member);
  }
  return retained;
};

const cleanMemberData = async (req, member, session) => {
  const retained = await prepareFinancialRetention(req, member, session);
  const scope = { tenantId: req.tenantId, businessId: member.businessId, memberId: member._id };
  const attendanceScope = {
    tenantId: req.tenantId,
    businessId: member.businessId,
    $or: [
      { memberId: member._id },
      { subjectType: 'Member', subjectId: member._id }
    ]
  };
  const biometricScope = {
    tenantId: req.tenantId,
    businessId: member.businessId,
    $or: [
      { memberId: member._id },
      { subjectType: 'Member', subjectId: member._id }
    ]
  };
  const counts = {};
  const trashItem = await ensureMemberTrashRecord(req, member, session);

  counts.deletedAttendanceCount = await executeDeletionStage({
    member, session, key: 'attendance', model: Attendance, filter: attendanceScope
  });
  counts.deletedBiometricEnrollmentCount = await executeDeletionStage({
    member, session, key: 'biometric-enrollment', model: BiometricEnrollment,
    filter: { tenantId: req.tenantId, memberId: member._id }
  });
  counts.revokedBiometricCredentialCount = await executeDeletionStage({
    member,
    session,
    key: 'biometric-credentials',
    model: BiometricCredential,
    filter: biometricScope,
    operation: 'updateMany',
    update: {
      $set: {
        registrationStatus: 'Revoked',
        consentStatus: 'Withdrawn',
        revokedAt: new Date(),
        revokedBy: req.owner._id
      },
      $unset: { encryptedTemplate: 1 }
    }
  });

  const membershipFilter = { ...scope };
  if (retained.membershipIds.length) {
    membershipFilter._id = {
      $nin: retained.membershipIds.map(id => new mongoose.Types.ObjectId(id))
    };
  }
  counts.deletedMembershipCount = await executeDeletionStage({
    member, session, key: 'memberships', model: MemberMembership, filter: membershipFilter
  });
  counts.deletedTrainerAssignmentCount = await executeDeletionStage({
    member, session, key: 'trainer-assignments', model: TrainerAssignment, filter: scope
  });
  counts.deletedTrainerSessionCount = await executeDeletionStage({
    member, session, key: 'trainer-sessions', model: TrainerSession, filter: scope
  });
  counts.deletedTrainerScheduleCount = await executeDeletionStage({
    member, session, key: 'trainer-schedules', model: TrainerSessionSchedule, filter: scope
  });
  counts.deletedFeedbackCount = await executeDeletionStage({
    member, session, key: 'feedback', model: Feedback, filter: scope
  });
  counts.deletedFeedbackLinkCount = await executeDeletionStage({
    member, session, key: 'feedback-links', model: TrainerFeedbackLink, filter: scope
  });

  const enquiryFilter = {
    tenantId: req.tenantId,
    businessId: member.businessId,
    ...(member.sourceEnquiryId
      ? { $or: [{ _id: member.sourceEnquiryId }, { convertedMemberId: member._id }] }
      : { convertedMemberId: member._id })
  };
  counts.deletedEnquiryCount = await executeDeletionStage({
    member, session, key: 'source-enquiries', model: Enquiry, filter: enquiryFilter
  });
  counts.scrubbedImportReportCount = await executeDeletionStage({
    member,
    session,
    key: 'import-reports',
    model: MemberImportBatch,
    filter: {
      tenantId: req.tenantId,
      businessId: member.businessId,
      'report.memberId': member._id
    },
    operation: 'updateMany',
    update: {
      $set: {
        'report.$[report].fullName': 'Deleted member',
        'report.$[report].phone': '',
        'report.$[report].legacyMemberId': '',
        'report.$[report].memberId': null,
        'report.$[report].reason': 'Member data removed'
      }
    },
    operationOptions: { arrayFilters: [{ 'report.memberId': member._id }] }
  });

  const campaignCollection = mongoose.connection.collection('globalmessagecampaigns');
  counts.scrubbedCampaignRecipientCount = await executeDeletionStage({
    member,
    session,
    key: 'legacy-campaign-recipients',
    model: campaignCollection,
    filter: {
      tenantId: req.tenantId,
      businessId: member.businessId,
      'recipients.memberId': member._id
    },
    operation: 'updateMany',
    update: {
      $set: {
        'recipients.$[recipient].memberId': null,
        'recipients.$[recipient].memberName': 'Deleted member',
        'recipients.$[recipient].mobile': '',
        'recipients.$[recipient].expiryDate': null,
        'recipients.$[recipient].planName': ''
      }
    },
    operationOptions: { arrayFilters: [{ 'recipient.memberId': member._id }] }
  });
  await executeDeletionStage({
    member,
    session,
    key: 'legacy-campaign-current-recipient',
    model: campaignCollection,
    filter: {
      tenantId: req.tenantId,
      businessId: member.businessId,
      currentRecipientId: member._id
    },
    operation: 'updateMany',
    update: { $set: { currentRecipientId: null } }
  });

  if (!session) {
    Object.assign(counts, member.deletionProgress?.counts || {});
  }
  return { counts, retained, trashItemId: trashItem._id };
};

const anonymizeDeletedMember = async (member, session) => {
  member.fullName = 'Deleted member';
  member.phone = `DELETED-${member._id}`;
  member.email = '';
  member.gender = 'Other';
  member.dateOfBirth = null;
  member.address = '';
  member.emergencyContact = '';
  member.status = 'Inactive';
  member.notes = '';
  member.legacyMemberId = '';
  member.importBatchId = null;
  member.importedAt = null;
  member.importedBy = null;
  member.sourceEnquiryId = null;
  member.assignedTrainerId = null;
  member.additionalTrainerIds = [];
  member.qrTokenHash = null;
  member.deletedAt = member.deletedAt || new Date();
  member.deletionStatus = 'COMPLETED';
  member.deletionInProgress = false;
  member.deletionProgress = null;
  await member.save(session ? { session } : undefined);
};

const auditDeletion = async (req, member, result, session) => {
  const { counts, retained } = result;
  const record = {
    tenantId: req.tenantId,
    businessId: member.businessId,
    deletedMemberId: member._id,
    actorId: req.owner._id,
    retainedPaymentCount: retained.paymentCount,
    retainedMembershipCount: retained.membershipCount,
    deletedAttendanceCount: counts.deletedAttendanceCount || 0,
    deletedBiometricEnrollmentCount: counts.deletedBiometricEnrollmentCount || 0,
    revokedBiometricCredentialCount: counts.revokedBiometricCredentialCount || 0,
    deletedMembershipCount: counts.deletedMembershipCount || 0,
    deletedTrainerAssignmentCount: counts.deletedTrainerAssignmentCount || 0,
    deletedTrainerSessionCount: counts.deletedTrainerSessionCount || 0,
    deletedTrainerScheduleCount: counts.deletedTrainerScheduleCount || 0,
    deletedFeedbackCount: counts.deletedFeedbackCount || 0,
    deletedFeedbackLinkCount: counts.deletedFeedbackLinkCount || 0,
    deletedEnquiryCount: counts.deletedEnquiryCount || 0,
    scrubbedImportReportCount: counts.scrubbedImportReportCount || 0,
    scrubbedCampaignRecipientCount: counts.scrubbedCampaignRecipientCount || 0,
    retainedTrainerPaymentCount: retained.trainerPaymentCount,
    retainedTrainerPackageCount: retained.trainerPackageCount,
    retainedTrainerDueCount: retained.trainerDueCount,
    status: 'COMPLETED'
  };
  if (session) {
    await MemberDeletionAudit.create([record], { session });
  } else {
    await MemberDeletionAudit.updateOne(
      { tenantId: req.tenantId, deletedMemberId: member._id },
      { $set: record },
      { upsert: true }
    );
  }
};

const deletionResponse = (res, member, counts, retained, trashItemId) => res.status(200).json({
  success: true,
  message: 'Member profile and eligible operational data were deleted',
  trashItemId,
  deletedOperationalRecords: counts,
  retainedFinancialRecords: {
    payments: retained.paymentCount,
    memberships: retained.membershipCount,
    trainerPayments: retained.trainerPaymentCount,
    trainerPackages: retained.trainerPackageCount,
    trainerDues: retained.trainerDueCount
  }
});

const isTransactionUnavailable = error =>
  error.code === 20
  || error.codeName === 'IllegalOperation'
  || error.message?.includes('Transaction numbers are only allowed')
  || error.message?.includes('replica set member or mongos');

const completedDeletionResult = async (req, member) => {
  const [trashItem, audit] = await Promise.all([
    TrashItem.findOne({
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      originalModel: 'Member',
      originalId: member._id
    }).select('_id').lean(),
    MemberDeletionAudit.findOne({
      tenantId: req.tenantId,
      deletedMemberId: member._id
    }).lean()
  ]);
  return {
    member,
    trashItemId: trashItem?._id,
    counts: {},
    retained: {
      paymentCount: audit?.retainedPaymentCount || 0,
      membershipCount: audit?.retainedMembershipCount || 0,
      trainerPaymentCount: audit?.retainedTrainerPaymentCount || 0,
      trainerPackageCount: audit?.retainedTrainerPackageCount || 0,
      trainerDueCount: audit?.retainedTrainerDueCount || 0
    }
  };
};

const deleteMemberWithoutTransaction = async (req, id, member) => {
  if (member?.deletionStatus === 'COMPLETED') {
    return completedDeletionResult(req, member);
  }
  if (!member) {
    member = await Member.findOne({
      _id: id,
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      deletionStatus: 'IN_PROGRESS'
    }).select('+deletedAt +deletionStatus +deletionInProgress +deletionProgress +qrTokenHash');
  }
  if (!member) {
    member = await Member.findOne({
      _id: id,
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      deletedAt: null
    }).select('+deletedAt +deletionStatus +deletionInProgress +deletionProgress +qrTokenHash');
  }
  if (!member) {
    const completed = await Member.findOne({
      _id: id,
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      deletionStatus: 'COMPLETED'
    }).select('+deletionStatus');
    if (completed) return completedDeletionResult(req, completed);
    const error = new Error('Member not found');
    error.code = 'MEMBER_NOT_FOUND';
    throw error;
  }

  member.deletionStatus = 'IN_PROGRESS';
  member.deletionInProgress = true;
  member.deletedAt = member.deletedAt || new Date();
  await saveMemberProgress(member);
  const lockId = await ensureGymLock(req.tenantId, req.owner.businessId);
  await incrementGymLock(lockId, req.tenantId, req.owner.businessId);
  const result = await cleanMemberData(req, member, null);
  await auditDeletion(req, member, result, null);
  await anonymizeDeletedMember(member, null);
  return { member, ...result };
};

// Delete Member
exports.deleteMember = async (req, res) => {
  let session;
  try {
    const { id } = req.params;
    if (!req.owner || req.owner.role !== 'owner') {
      return res.status(403).json({
        success: false,
        message: 'Only the authenticated business owner can delete a member'
      });
    }
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid member ID' });
    }

    const memberScope = {
      _id: id,
      tenantId: req.tenantId,
      businessId: req.owner.businessId
    };
    const retryMember = await Member.findOne({
      ...memberScope,
      deletionStatus: 'IN_PROGRESS'
    }).select('+deletedAt +deletionStatus +deletionInProgress +deletionProgress +qrTokenHash');
    if (retryMember) {
      const result = await deleteMemberWithoutTransaction(req, id, retryMember);
      return deletionResponse(res, result.member, result.counts, result.retained, result.trashItemId);
    }
    const completedMember = await Member.findOne({
      ...memberScope,
      deletionStatus: 'COMPLETED'
    }).select('+deletionStatus');
    if (completedMember) {
      const result = await deleteMemberWithoutTransaction(req, id, completedMember);
      return deletionResponse(res, result.member, result.counts, result.retained, result.trashItemId);
    }

    const biometricLockId = await ensureGymLock(req.tenantId, req.owner.businessId);
    session = await mongoose.startSession();
    let deletionSummary;
    await session.withTransaction(async () => {
      const member = await Member.findOne({
        ...memberScope,
        deletedAt: null
      }).session(session);
      if (!member) {
        const error = new Error('Member not found');
        error.code = 'MEMBER_NOT_FOUND';
        throw error;
      }
      await incrementGymLock(biometricLockId, req.tenantId, req.owner.businessId, session);
      const result = await cleanMemberData(req, member, session);
      await auditDeletion(req, member, result, session);
      await anonymizeDeletedMember(member, session);
      deletionSummary = { member, ...result };
    });
    return deletionResponse(
      res,
      deletionSummary.member,
      deletionSummary.counts,
      deletionSummary.retained,
      deletionSummary.trashItemId
    );
  } catch (error) {
    if (error.code === 'MEMBER_NOT_FOUND') {
      return res.status(404).json({ success: false, message: 'Member not found' });
    }
    if (error.name === 'CastError') {
      return res.status(400).json({ success: false, message: 'Invalid member ID' });
    }
    if (isTransactionUnavailable(error)) {
      try {
        const result = await deleteMemberWithoutTransaction(req, req.params.id);
        return deletionResponse(res, result.member, result.counts, result.retained, result.trashItemId);
      } catch (fallbackError) {
        if (fallbackError.code === 'MEMBER_NOT_FOUND') {
          return res.status(404).json({ success: false, message: 'Member not found' });
        }
        console.error('Staged member deletion error:', fallbackError);
        return res.status(503).json({
          success: false,
          message: 'Member deletion is incomplete. Retry the request to safely continue.'
        });
      }
    }
    console.error('Delete Member Error:', error);
    return res.status(500).json({ success: false, message: 'Unable to delete member' });
  } finally {
    if (session) await session.endSession();
  }
};

// Generate Member QR Token
exports.generateMemberQR = async (req, res) => {
  try {
    const { id } = req.params;

    // Find member within logged-in owner's business
    const member = await Member.findOne({
      _id: id,
      tenantId: req.tenantId,
      deletedAt: null
    });

    if (!member) {
      return res.status(404).json({
        success: false,
        message: 'Member not found'
      });
    }

    // Generate secure random token
    const qrToken = crypto.randomBytes(32).toString('hex');

    // Store only SHA-256 hash in database
    member.qrTokenHash = crypto
      .createHash('sha256')
      .update(qrToken)
      .digest('hex');

    await member.save();

    // Return original token only once
    return res.status(200).json({
      success: true,
      message: 'Member QR token generated successfully',
      qrToken
    });

  } catch (error) {
    console.error('Generate QR Error:', error);

    return res.status(500).json({
      success: false,
      message: 'Unable to generate QR token'
    });
  }
};