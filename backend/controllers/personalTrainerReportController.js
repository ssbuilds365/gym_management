const Business = require('../models/Business');
const Member = require('../models/Member');
const TrainerPTPackage = require('../models/TrainerPTPackage');
const TrainerPTPayment = require('../models/TrainerPTPayment');
const TrainerMonthlyDue = require('../models/TrainerMonthlyDue');
const Attendance = require('../models/Attendance');
const Expense = require('../models/Expense');
const trainerController = require('./personalTrainerController');
const { REPORT_TIME_ZONE, resolvePersonalTrainerReportPeriod } = require('../utils/personalTrainerReportPeriods');
const { getDashboardPeriods } = require('../utils/dashboardPeriods');

const presentStatuses = ['Present', 'Late', 'Half Day'];
const payableStatuses = ['Success', 'Refunded'];
const successfulPaymentMatch = (scope, period) => ({
  ...scope,
  status: { $in: payableStatuses },
  paymentDate: { $gte: period.from, $lt: period.toExclusive }
});

const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const validateTrainerBusiness = async (req, res) => {
  const business = await Business.findById(req.tenantId)
    .select('businessType businessName timeZone')
    .lean();
  if (!business) {
    res.status(404).json({ success: false, message: 'Business not found' });
    return null;
  }
  if (business.businessType !== 'Personal Trainer') {
    res.status(403).json({ success: false, message: 'This report is available only for Personal Trainer accounts' });
    return null;
  }
  if (!req.owner?._id || !req.owner?.businessId) {
    res.status(403).json({ success: false, message: 'Personal Trainer account context is unavailable' });
    return null;
  }
  return business;
};

const getPeriod = (req, res) => {
  const period = resolvePersonalTrainerReportPeriod(req.query);
  if (!period) {
    res.status(400).json({
      success: false,
      message: 'Select a valid reporting period. Custom ranges must be ordered and no longer than 366 days.'
    });
    return null;
  }
  return period;
};

const buildAttendanceMatch = (scope, period) => ({
  ...scope,
  subjectType: { $in: ['Member', null] },
  memberId: { $ne: null },
  $or: [
    { attendanceDate: { $gte: period.from, $lt: period.toExclusive } },
    {
      $and: [
        { $or: [{ attendanceDate: { $exists: false } }, { attendanceDate: null }] },
        { checkIn: { $gte: period.from, $lt: period.toExclusive } }
      ]
    }
  ]
});

const attendancePipeline = (scope, period) => [
  { $match: buildAttendanceMatch(scope, period) },
  { $addFields: { reportDate: { $ifNull: ['$attendanceDate', '$checkIn'] } } },
  { $sort: { checkIn: 1 } },
  {
    $group: {
      _id: {
        memberId: '$memberId',
        date: { $dateToString: { format: '%Y-%m-%d', date: '$reportDate', timezone: period.timeZone } }
      },
      present: { $max: { $cond: [{ $in: ['$status', presentStatuses] }, 1, 0] } },
      absent: { $max: { $cond: [{ $eq: ['$status', 'Absent'] }, 1, 0] } }
    }
  },
  {
    $group: {
      _id: '$_id.date',
      totalAttendance: { $sum: 1 },
      presentDays: { $sum: '$present' },
      absentDays: {
        $sum: {
          $cond: [{ $and: [{ $eq: ['$present', 0] }, { $eq: ['$absent', 1] }] }, 1, 0]
        }
      }
    }
  },
  { $sort: { _id: 1 } }
];

const planOverviewPipeline = (scope, period) => [
  {
    $match: {
      ...scope,
      status: { $ne: 'Cancelled' },
      $or: [
        { startDate: { $lte: period.from }, endDate: { $gte: period.from } },
        { startDate: { $lt: period.toExclusive }, endDate: { $gte: period.toDayStart } },
        { endDate: { $gte: period.from, $lt: period.toExclusive } }
      ]
    }
  },
  {
    $lookup: {
      from: Member.collection.name,
      localField: 'memberId',
      foreignField: '_id',
      pipeline: [
        { $match: { tenantId: scope.tenantId, businessId: scope.businessId, deletedAt: null } },
        { $project: { _id: 1 } }
      ],
      as: 'reportMember'
    }
  },
  { $match: { 'reportMember.0': { $exists: true } } },
  {
    $group: {
      _id: '$memberId',
      activeAtStart: {
        $max: {
          $cond: [
            { $and: [{ $lte: ['$startDate', period.from] }, { $gte: ['$endDate', period.from] }] },
            1,
            0
          ]
        }
      },
      activeAtEnd: {
        $max: {
          $cond: [
            { $and: [{ $lt: ['$startDate', period.toExclusive] }, { $gte: ['$endDate', period.toDayStart] }] },
            1,
            0
          ]
        }
      },
      expiringPlans: {
        $sum: {
          $cond: [
            { $and: [{ $gte: ['$endDate', period.from] }, { $lt: ['$endDate', period.toExclusive] }] },
            1,
            0
          ]
        }
      },
    }
  },
  {
    $group: {
      _id: null,
      retentionCohort: { $sum: '$activeAtStart' },
      retainedMembers: { $sum: { $cond: [{ $and: [{ $eq: ['$activeAtStart', 1] }, { $eq: ['$activeAtEnd', 1] }] }, 1, 0] } },
      expiringPlans: { $sum: '$expiringPlans' }
    }
  }
];

const summarizeAttendance = daily => {
  const summary = daily.reduce((result, row) => ({
    totalAttendance: result.totalAttendance + Number(row.totalAttendance || 0),
    presentDays: result.presentDays + Number(row.presentDays || 0),
    absentDays: result.absentDays + Number(row.absentDays || 0)
  }), { totalAttendance: 0, presentDays: 0, absentDays: 0 });
  const attendanceDays = summary.presentDays + summary.absentDays;
  return {
    ...summary,
    attendancePercentage: attendanceDays
      ? Number(((summary.presentDays / attendanceDays) * 100).toFixed(2))
      : 0
  };
};

exports.getPTReportOverview = async (req, res) => {
  try {
    const business = await validateTrainerBusiness(req, res);
    if (!business) return;
    const period = getPeriod(req, res);
    if (!period) return;
    const scope = { tenantId: req.tenantId, businessId: req.owner.businessId };
    const now = new Date();
    const currentPeriods = getDashboardPeriods(now, REPORT_TIME_ZONE);
    const currentFrom = new Date(Math.min(
      currentPeriods.todayStart.getTime(),
      currentPeriods.weekStart.getTime(),
      currentPeriods.monthStart.getTime()
    ));

    const [
      memberRows,
      packageRows,
      expiredPlanCount,
      pendingRows,
      selectedPayments,
      refundRows,
      currentCollections,
      dailyCollections,
      expenseRows,
      attendanceRows,
      sessions
    ] = await Promise.all([
      Member.aggregate([
        { $match: { ...scope, deletedAt: null } },
        {
          $group: {
            _id: null,
            totalMembers: { $sum: 1 },
            activeMembers: { $sum: { $cond: [{ $eq: ['$status', 'Active'] }, 1, 0] } },
            newMembers: {
              $sum: {
                $cond: [
                  { $and: [{ $gte: ['$joiningDate', period.from] }, { $lt: ['$joiningDate', period.toExclusive] }] },
                  1,
                  0
                ]
              }
            }
          }
        }
      ]),
      TrainerPTPackage.aggregate(planOverviewPipeline(scope, period)),
      TrainerPTPackage.countDocuments({
        ...scope,
        status: { $ne: 'Cancelled' },
        $or: [
          { status: 'Expired' },
          { endDate: { $lt: currentPeriods.todayStart } }
        ]
      }),
      TrainerMonthlyDue.aggregate([
        {
          $match: {
            ...scope,
            status: { $ne: 'PAID' },
            remainingMinor: { $gt: 0 }
          }
        },
        {
          $group: {
            _id: null,
            pendingMinor: { $sum: '$remainingMinor' },
            memberIds: { $addToSet: '$memberId' }
          }
        },
        { $project: { pendingMinor: 1, pendingPaymentMembers: { $size: '$memberIds' } } }
      ]),
      TrainerPTPayment.aggregate([
        { $match: successfulPaymentMatch(scope, period) },
        {
          $group: {
            _id: null,
            totalRevenueMinor: { $sum: '$amountMinor' },
            successfulTransactions: { $sum: 1 }
          }
        }
      ]),
      TrainerPTPayment.aggregate([
        {
          $match: {
            ...scope,
            status: { $in: payableStatuses },
            'refunds.refundedAt': { $gte: period.from, $lt: period.toExclusive }
          }
        },
        { $unwind: '$refunds' },
        { $match: { 'refunds.refundedAt': { $gte: period.from, $lt: period.toExclusive } } },
        { $group: { _id: null, refundMinor: { $sum: '$refunds.amountMinor' } } }
      ]),
      TrainerPTPayment.aggregate([
        {
          $match: {
            ...scope,
            status: { $in: payableStatuses },
            paymentDate: { $gte: currentFrom, $lt: currentPeriods.tomorrowStart }
          }
        },
        {
          $group: {
            _id: null,
            todayMinor: {
              $sum: { $cond: [{ $gte: ['$paymentDate', currentPeriods.todayStart] }, '$amountMinor', 0] }
            },
            weeklyMinor: {
              $sum: { $cond: [{ $gte: ['$paymentDate', currentPeriods.weekStart] }, '$amountMinor', 0] }
            },
            monthlyMinor: {
              $sum: { $cond: [{ $gte: ['$paymentDate', currentPeriods.monthStart] }, '$amountMinor', 0] }
            }
          }
        }
      ]),
      TrainerPTPayment.aggregate([
        { $match: successfulPaymentMatch(scope, period) },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$paymentDate', timezone: period.timeZone } },
            amountMinor: { $sum: '$amountMinor' }
          }
        },
        { $sort: { _id: 1 } }
      ]),
      Expense.aggregate([
        {
          $match: {
            ...scope,
            deletedAt: null,
            archivedAt: null,
            expenseDate: { $gte: period.from, $lt: period.toExclusive }
          }
        },
        {
          $facet: {
            summary: [{ $group: { _id: null, totalMinor: { $sum: '$amountMinor' } } }],
            categories: [
              { $group: { _id: '$category', amountMinor: { $sum: '$amountMinor' } } },
              { $sort: { amountMinor: -1, _id: 1 } }
            ]
          }
        }
      ]),
      Attendance.aggregate(attendancePipeline(scope, period)),
      trainerController.getTrainerSessionsForRange(
        req,
        { ...business, timeZone: REPORT_TIME_ZONE },
        period.fromDate,
        period.toDate
      )
    ]);

    const members = memberRows[0] || {};
    const plans = packageRows[0] || {};
    const pending = pendingRows[0] || {};
    const revenueMinor = selectedPayments[0]?.totalRevenueMinor || 0;
    const refundMinor = refundRows[0]?.refundMinor || 0;
    const netCollectionMinor = revenueMinor - refundMinor;
    const expenseMinor = expenseRows[0]?.summary?.[0]?.totalMinor || 0;
    const attendance = summarizeAttendance(attendanceRows || []);
    const periodSessions = Array.isArray(sessions) ? sessions : [];
    const completedSessions = periodSessions.filter(session => session.status === 'Completed').length;
    const pendingSessions = periodSessions.filter(session => session.status === 'Scheduled').length;
    const cancelledSessions = periodSessions.filter(session => session.status === 'Cancelled').length;
    const upcomingSessions = periodSessions.filter(session =>
      session.status === 'Scheduled' && new Date(session.startAt) >= now
    ).length;
    const collectionRows = currentCollections[0] || {};
    const retentionCohort = plans.retentionCohort || 0;

    return res.json({
      success: true,
      business: { businessName: business.businessName || 'Personal Trainer' },
      trainer: { name: req.owner.name || 'Personal Trainer' },
      period: { from: period.fromDate, to: period.toDate, timezone: period.timeZone, period: period.period },
      summary: {
        totalRevenue: revenueMinor / 100,
        netCollection: netCollectionMinor / 100,
        pendingFees: (pending.pendingMinor || 0) / 100,
        totalExpenses: expenseMinor / 100,
        netProfit: netCollectionMinor / 100 - expenseMinor / 100,
        todayCollection: (collectionRows.todayMinor || 0) / 100,
        weeklyCollection: (collectionRows.weeklyMinor || 0) / 100,
        monthlyCollection: (collectionRows.monthlyMinor || 0) / 100,
        totalMembers: members.totalMembers || 0,
        activeMembers: members.activeMembers || 0,
        inactiveMembers: Math.max(0, (members.totalMembers || 0) - (members.activeMembers || 0)),
        newMembers: members.newMembers || 0,
        retentionCohort,
        retainedMembers: plans.retainedMembers || 0,
        retentionRate: retentionCohort
          ? Number((((plans.retainedMembers || 0) / retentionCohort) * 100).toFixed(2))
          : 0,
        expiringPlans: plans.expiringPlans || 0,
        expiredPlans: expiredPlanCount || 0,
        pendingPaymentMembers: pending.pendingPaymentMembers || 0,
        totalAttendance: attendance.totalAttendance,
        averageAttendance: Number((attendance.presentDays / period.calendarDays).toFixed(2)),
        presentDays: attendance.presentDays,
        absentDays: attendance.absentDays,
        attendancePercentage: attendance.attendancePercentage,
        totalSessions: periodSessions.length,
        completedSessions,
        pendingSessions,
        cancelledSessions,
        upcomingSessions
      },
      charts: {
        dailyCollections: (dailyCollections || []).map(row => ({
          date: row._id,
          amount: Number((row.amountMinor || 0) / 100)
        })),
        expenseCategories: (expenseRows[0]?.categories || []).map(row => ({
          name: row._id || 'Uncategorized',
          amount: Number((row.amountMinor || 0) / 100)
        })),
        attendanceTrend: (attendanceRows || []).map(row => ({
          date: row._id,
          visits: row.presentDays || 0,
          attendanceRecords: row.totalAttendance || 0
        }))
      },
      capabilities: { pdf: true, excel: true, csv: true, print: true }
    });
  } catch (error) {
    console.error('PT report overview error:', error);
    return res.status(500).json({ success: false, message: 'Unable to generate Personal Trainer reports' });
  }
};

exports.getPTReportDetails = async (req, res) => {
  try {
    const business = await validateTrainerBusiness(req, res);
    if (!business) return;
    const period = getPeriod(req, res);
    if (!period) return;
    const type = String(req.query.type || '');
    const supported = new Set(['pt-clients', 'pt-plans', 'pt-payments', 'pt-sessions', 'pt-attendance']);
    if (!supported.has(type)) {
      return res.status(400).json({ success: false, message: 'Select a supported Personal Trainer report' });
    }
    const scope = { tenantId: req.tenantId, businessId: req.owner.businessId };
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.max(1, Math.min(5000, Number.parseInt(req.query.limit, 10) || 25));
    const search = String(req.query.search || '').trim().slice(0, 100);
    const regex = search ? new RegExp(escapeRegex(search), 'i') : null;
    let records = [];
    let total = 0;

    if (type === 'pt-clients') {
      const filter = { ...scope, deletedAt: null };
      if (regex) filter.$or = [{ fullName: regex }, { phone: regex }, { legacyMemberId: regex }];
      [records, total] = await Promise.all([
        Member.find(filter).select('fullName phone legacyMemberId status joiningDate')
          .sort({ joiningDate: -1, _id: 1 }).skip((page - 1) * limit).limit(limit).lean(),
        Member.countDocuments(filter)
      ]);
      records = records.map(member => ({
        clientName: member.fullName || '',
        memberId: member.legacyMemberId || '',
        phone: member.phone || '',
        status: member.status || 'Inactive',
        joiningDate: member.joiningDate || null
      }));
    } else if (type === 'pt-plans') {
      const filter = {
        ...scope,
        status: { $ne: 'Cancelled' },
        startDate: { $lt: period.toExclusive },
        endDate: { $gte: period.from }
      };
      if (regex) {
        const memberIds = await Member.find({
          ...scope,
          deletedAt: null,
          $or: [{ fullName: regex }, { phone: regex }, { legacyMemberId: regex }]
        }).distinct('_id');
        filter.$or = [{ memberId: { $in: memberIds } }, { packageName: regex }];
      }
      [records, total] = await Promise.all([
        TrainerPTPackage.find(filter).populate('memberId', 'fullName phone legacyMemberId')
          .sort({ endDate: 1, _id: 1 }).skip((page - 1) * limit).limit(limit).lean(),
        TrainerPTPackage.countDocuments(filter)
      ]);
      records = records.map(plan => ({
        clientName: plan.memberId?.fullName || '',
        memberId: plan.memberId?.legacyMemberId || '',
        phone: plan.memberId?.phone || '',
        planName: plan.packageName || '',
        agreedFee: (plan.totalFeeMinor || 0) / 100,
        startDate: plan.startDate || null,
        expiryDate: plan.endDate || null,
        status: plan.status || ''
      }));
    } else if (type === 'pt-payments') {
      const filter = { ...scope, paymentDate: { $gte: period.from, $lt: period.toExclusive } };
      if (regex) {
        const memberIds = await Member.find({
          ...scope,
          deletedAt: null,
          $or: [{ fullName: regex }, { phone: regex }, { legacyMemberId: regex }]
        }).distinct('_id');
        filter.$or = [{ memberId: { $in: memberIds } }, { transactionReference: regex }];
      }
      [records, total] = await Promise.all([
        TrainerPTPayment.find(filter).populate('memberId', 'fullName phone legacyMemberId')
          .populate('packageId', 'packageName')
          .sort({ paymentDate: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        TrainerPTPayment.countDocuments(filter)
      ]);
      records = records.map(payment => ({
        clientName: payment.memberId?.fullName || '',
        memberId: payment.memberId?.legacyMemberId || '',
        phone: payment.memberId?.phone || '',
        planName: payment.packageId?.packageName || '',
        amount: (payment.amountMinor || 0) / 100,
        refundedAmount: (payment.refunds || []).reduce((sum, refund) => sum + (refund.amountMinor || 0), 0) / 100,
        paymentMethod: payment.paymentMethod || '',
        paymentDate: payment.paymentDate || null,
        status: payment.status || '',
        transactionReference: payment.transactionReference || ''
      }));
    } else if (type === 'pt-sessions') {
      records = await trainerController.getTrainerSessionsForRange(
        req,
        { ...business, timeZone: REPORT_TIME_ZONE },
        period.fromDate,
        period.toDate,
        { search }
      ) || [];
      total = records.length;
      records = records.slice((page - 1) * limit, page * limit).map(session => ({
        clientName: session.memberId?.fullName || '',
        title: session.title || '',
        startAt: session.startAt,
        endAt: session.endAt,
        status: session.status || '',
        rescheduled: Boolean(session.rescheduled)
      }));
    } else {
      const filter = buildAttendanceMatch(scope, period);
      if (regex) {
        const memberIds = await Member.find({
          ...scope,
          deletedAt: null,
          $or: [{ fullName: regex }, { phone: regex }, { legacyMemberId: regex }]
        }).distinct('_id');
        filter.memberId = { $in: memberIds };
      }
      [records, total] = await Promise.all([
        Attendance.find(filter).populate('memberId', 'fullName phone legacyMemberId')
          .sort({ attendanceDate: -1, checkIn: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        Attendance.countDocuments(filter)
      ]);
      records = records.map(row => ({
        clientName: row.memberId?.fullName || '',
        memberId: row.memberId?.legacyMemberId || '',
        attendanceDate: row.attendanceDate || row.checkIn || null,
        status: row.status || '',
        attendanceType: row.attendanceType || '',
        checkIn: row.checkIn || null,
        checkOut: row.checkOut || null
      }));
    }

    return res.json({
      success: true,
      business: { businessName: business.businessName || 'Personal Trainer' },
      trainer: { name: req.owner.name || 'Personal Trainer' },
      period: { from: period.fromDate, to: period.toDate, timezone: period.timeZone, period: period.period },
      records,
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
      truncated: total > records.length
    });
  } catch (error) {
    console.error('PT report details error:', error);
    return res.status(500).json({ success: false, message: 'Unable to load Personal Trainer report details' });
  }
};
