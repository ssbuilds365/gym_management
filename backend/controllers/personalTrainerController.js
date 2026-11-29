const mongoose = require('mongoose');
const crypto = require('crypto');
const Business = require('../models/Business');
const Member = require('../models/Member');
const Payment = require('../models/Payment');
const Expense = require('../models/Expense');
const TrainerPTPackage = require('../models/TrainerPTPackage');
const TrainerSession = require('../models/TrainerSession');
const PersonalNote = require('../models/PersonalNote');
const TrainerSessionSchedule = require('../models/TrainerSessionSchedule');
const TrainerPTPayment = require('../models/TrainerPTPayment');
const Attendance = require('../models/Attendance');
const FeedbackSettings = require('../models/FeedbackSettings');
const Feedback = require('../models/Feedback');
const { isValidTimeZone, DEFAULT_TIME_ZONE } = require('../utils/membershipExpiry');
const { localDateTimeToUtc, getLocalDateParts } = require('../utils/dashboardPeriods');
const { getDashboardPeriods } = require('../utils/dashboardPeriods');
const { resolveReportPeriod } = require('../utils/reportPeriods');
const { getExpiringPTWindow, getRemainingDays } = require('../utils/expiringPTClients');
const config = require('../config/env');
const { toMinorUnits, fromMinorUnits } = require('../utils/currency');
const { netPaymentMinor } = require('../utils/trainerFinance');

const validId = id => mongoose.Types.ObjectId.isValid(String(id));

const ensurePersonalTrainer = async (req, res) => {
  const business = await Business.findById(req.tenantId).select('businessType timeZone businessName').lean();
  if (!business) {
    res.status(404).json({ success: false, message: 'Business not found' });
    return null;
  }
  if (business.businessType !== 'Personal Trainer') {
    res.status(403).json({ success: false, message: 'This feature is available only for Personal Trainer accounts' });
    return null;
  }
  return business;
};

const parseTime = value => {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || '').trim());
  return match ? { hour: Number(match[1]), minute: Number(match[2]) } : null;
};

const parseLocalDateTime = (date, time, timeZone) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return null;
  const parsed = parseTime(time);
  if (!parsed) return null;
  const dateParts = date.split('-').map(Number);
  const check = new Date(Date.UTC(dateParts[0], dateParts[1] - 1, dateParts[2]));
  if (
    check.getUTCFullYear() !== dateParts[0] ||
    check.getUTCMonth() + 1 !== dateParts[1] ||
    check.getUTCDate() !== dateParts[2]
  ) return null;
  return localDateTimeToUtc({
    year: dateParts[0],
    month: dateParts[1],
    day: dateParts[2],
    ...parsed
  }, timeZone);
};

const parseDateParts = value => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return null;
  const [year, month, day] = value.split('-').map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day
    ? { year, month, day }
    : null;
};

const addUtcDays = (value, count) => new Date(value.getTime() + count * 24 * 60 * 60 * 1000);

const getScheduleDates = (startDate, endDate, repeat, weekdays) => {
  const start = parseDateParts(startDate);
  const end = parseDateParts(endDate);
  if (!start) return [];
  const startUtc = new Date(Date.UTC(start.year, start.month - 1, start.day));
  const lastUtc = end
    ? new Date(Date.UTC(end.year, end.month - 1, end.day))
    : addUtcDays(startUtc, 365);
  if (lastUtc < startUtc) return [];
  const dates = [];
  const startJsDay = startUtc.getUTCDay();
  for (let cursor = startUtc; cursor <= lastUtc && dates.length < 366; cursor = addUtcDays(cursor, 1)) {
    const jsDay = cursor.getUTCDay();
    if (repeat === 'daily') dates.push(cursor.toISOString().slice(0, 10));
    if (repeat === 'weekly' && jsDay === startJsDay) dates.push(cursor.toISOString().slice(0, 10));
    if (repeat === 'custom' && weekdays.includes(jsDay)) dates.push(cursor.toISOString().slice(0, 10));
  }
  return dates;
};

const serializeSession = session => {
  const member = session.memberId && typeof session.memberId === 'object' ? session.memberId : null;
  return {
    ...session,
    client: member ? {
      _id: member._id,
      fullName: member.fullName,
      phone: member.phone,
      memberId: member.memberId
    } : null
  };
};

exports.searchPTMembersForAttendance = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const query = String(req.query.query || '').trim().slice(0, 100);
    if (!query) return res.json({ success: true, members: [] });
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const filter = {
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      deletedAt: null,
      $or: [
        { fullName: { $regex: escaped, $options: 'i' } },
        { phone: { $regex: escaped, $options: 'i' } },
        { legacyMemberId: { $regex: escaped, $options: 'i' } }
      ]
    };
    if (/^[a-f\d]{24}$/i.test(query)) filter.$or.push({ _id: query });
    const members = await Member.find(filter)
      .select('_id fullName phone legacyMemberId joiningDate status')
      .sort({ fullName: 1 })
      .limit(10)
      .lean();
    return res.json({
      success: true,
      members: members.map(member => ({
        id: String(member._id),
        name: member.fullName,
        publicId: member.legacyMemberId || String(member._id),
        contactNumber: member.phone || '',
        joiningDate: member.joiningDate,
        status: member.status
      }))
    });
  } catch (error) {
    console.error('PT attendance member search error:', error);
    return res.status(500).json({ success: false, message: 'Unable to search Personal Training clients' });
  }
};

exports.getPTMemberAttendanceReport = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const memberId = String(req.query.memberId || '').trim();
    const month = Number.parseInt(req.query.month, 10);
    const year = Number.parseInt(req.query.year, 10);
    if (!validId(memberId) || !Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year)) {
      return res.status(400).json({ success: false, message: 'Select a valid client, month and year' });
    }
    const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
    const member = await Member.findOne({
      _id: memberId,
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      deletedAt: null
    }).select('_id fullName phone legacyMemberId joiningDate status').lean();
    if (!member) return res.status(404).json({ success: false, message: 'Client not found in this Personal Trainer account' });

    const monthStart = localDateTimeToUtc({ year, month, day: 1 }, timeZone);
    const nextMonth = month === 12 ? 1 : month + 1;
    const nextYear = month === 12 ? year + 1 : year;
    const nextStart = localDateTimeToUtc({ year: nextYear, month: nextMonth, day: 1 }, timeZone);
    const attendance = await Attendance.find({
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      memberId: member._id,
      $or: [
        { attendanceDate: { $gte: monthStart, $lt: nextStart } },
        { attendanceDate: { $exists: false }, checkIn: { $gte: monthStart, $lt: nextStart } },
        { attendanceDate: null, checkIn: { $gte: monthStart, $lt: nextStart } }
      ]
    }).sort({ attendanceDate: 1, checkIn: 1 }).lean();

    const byDate = new Map();
    for (const row of attendance) {
      const reference = row.attendanceDate || row.checkIn;
      if (!reference) continue;
      const parts = getLocalDateParts(new Date(reference), timeZone);
      const key = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
      const existing = byDate.get(key);
      if (!existing || (row.checkIn && existing.checkIn && new Date(row.checkIn) < new Date(existing.checkIn))) {
        byDate.set(key, row);
      }
    }

    const nowParts = getLocalDateParts(new Date(), timeZone);
    const todayKey = `${nowParts.year}-${String(nowParts.month).padStart(2, '0')}-${String(nowParts.day).padStart(2, '0')}`;
    const joiningParts = member.joiningDate ? getLocalDateParts(new Date(member.joiningDate), timeZone) : null;
    const joiningKey = joiningParts ? `${joiningParts.year}-${String(joiningParts.month).padStart(2, '0')}-${String(joiningParts.day).padStart(2, '0')}` : null;
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const daily = [];
    let presentDays = 0;
    let absentDays = 0;
    let halfDays = 0;
    let eligibleWorkingDays = 0;
    let presentEquivalent = 0;
    let totalWorkingMinutes = 0;
    let totalAttendanceRecords = 0;

    for (let day = 1; day <= daysInMonth; day += 1) {
      const key = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const record = byDate.get(key);
      if (record) totalAttendanceRecords += 1;
      const future = key > todayKey;
      const beforeJoining = joiningKey && key < joiningKey;
      let status = future ? 'Not Scheduled/Future' : 'Absent';
      if (record) {
        status = record.status === 'Half Day' ? 'Half Day'
          : record.status === 'Leave' ? 'Approved Leave'
          : 'Present';
      } else if (beforeJoining || future) {
        status = 'Not Scheduled/Future';
      }
      let workingMinutes = 0;
      if (record?.checkIn) {
        const checkIn = new Date(record.checkIn);
        const checkOut = record.checkOut ? new Date(record.checkOut) : null;
        if (checkOut && checkOut >= checkIn) workingMinutes = Math.floor((checkOut - checkIn) / 60000);
        totalWorkingMinutes += workingMinutes;
      }
      if (!future && !beforeJoining && member.status === 'Active') {
        if (status === 'Present') {
          eligibleWorkingDays += 1;
          presentEquivalent += 1;
          presentDays += 1;
        } else if (status === 'Half Day') {
          eligibleWorkingDays += 1;
          presentEquivalent += 0.5;
          halfDays += 1;
        } else if (status === 'Absent') {
          eligibleWorkingDays += 1;
          absentDays += 1;
        } else if (status === 'Approved Leave') {
          // Approved leave is excluded from the Gym Owner equivalent denominator.
        }
      }
      daily.push({
        date: key,
        status,
        checkIn: record?.checkIn || null,
        checkOut: record?.checkOut || null,
        durationMinutes: record?.durationMinutes ?? (workingMinutes || null),
        workingMinutes,
        attendanceSource: record?.attendanceType || null
      });
    }
    const attendancePercentage = eligibleWorkingDays
      ? Number(((presentEquivalent / eligibleWorkingDays) * 100).toFixed(2))
      : 0;
    return res.json({
      success: true,
      businessName: business.businessName,
      trainerName: req.owner.name || 'Personal Trainer',
      timeZone,
      person: {
        id: String(member._id),
        name: member.fullName,
        publicId: member.legacyMemberId || String(member._id),
        contactNumber: member.phone || '',
        joiningDate: member.joiningDate,
        status: member.status
      },
      month,
      year,
      summary: {
        presentDays,
        absentDays,
        halfDays,
        totalAttendanceRecords,
        attendancePercentage,
        totalWorkingHours: totalWorkingMinutes ? Number((totalWorkingMinutes / 60).toFixed(2)) : null
      },
      daily
    });
  } catch (error) {
    console.error('PT member attendance report error:', error);
    return res.status(500).json({ success: false, message: 'Unable to generate the Personal Trainer attendance report' });
  }
};

exports.getPTBirthdays = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
    const today = getLocalDateParts(new Date(), timeZone);
    const members = await Member.aggregate([
      { $match: {
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        deletedAt: null,
        dateOfBirth: { $type: 'date' }
      } },
      { $addFields: {
        birthdayParts: { $dateToParts: { date: '$dateOfBirth', timezone: 'UTC' } }
      } },
      { $match: {
        'birthdayParts.month': today.month,
        'birthdayParts.day': today.day
      } },
      { $sort: { fullName: 1, _id: 1 } },
      { $project: { fullName: 1, phone: 1, dateOfBirth: 1 } }
    ]);
    return res.json({
      success: true,
      date: `${today.year}-${String(today.month).padStart(2, '0')}-${String(today.day).padStart(2, '0')}`,
      timeZone,
      members: members.map(member => ({
        _id: member._id,
        fullName: member.fullName,
        phone: member.phone,
        dateOfBirth: member.dateOfBirth,
        age: today.year - new Date(member.dateOfBirth).getUTCFullYear()
      }))
    });
  } catch (error) {
    console.error('PT birthdays error:', error);
    return res.status(500).json({ success: false, message: 'Unable to load today\'s birthdays' });
  }
};

exports.getDashboardSummary = async (req, res) => {
    try {
      const business = await ensurePersonalTrainer(req, res);
      if (!business) return;
      const memberCounts = await Member.aggregate([
        { $match: { tenantId: req.tenantId, businessId: req.owner.businessId, deletedAt: null } },
        { $group: { _id: null, total: { $sum: 1 }, active: { $sum: { $cond: [{ $eq: ['$status', 'Active'] }, 1, 0] } } } }
      ]);
      const result = memberCounts[0] || { total: 0, active: 0 };
      return res.json({
        success: true,
        summary: {
          totalMembers: result.total,
          activeMembers: result.active,
          inactiveMembers: Math.max(0, result.total - result.active)
        }
      });
    } catch (error) {
      console.error('Personal trainer summary error:', error);
      return res.status(500).json({ success: false, message: 'Unable to load member summary' });
    }
  };

exports.getDashboardFinancials = async (req, res) => {
    try {
      const business = await ensurePersonalTrainer(req, res);
      if (!business) return;
      const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
      const period = resolveReportPeriod({
        period: req.query.period || 'month',
        from: req.query.from,
        to: req.query.to,
        timezone: timeZone
      });
      if (!period) return res.status(400).json({ success: false, message: 'Invalid revenue date range' });

      const periods = getDashboardPeriods(new Date(), timeZone);
      const [selectedPayments, todayPayments, weekPayments, monthPayments, expenseTotals, packages, refunds] = await Promise.all([
        TrainerPTPayment.find({
          tenantId: req.tenantId,
          businessId: req.owner.businessId,
          paymentDate: { $gte: period.from, $lt: period.toExclusive }
        }).select('amountMinor status refunds').lean(),
        TrainerPTPayment.find({
          tenantId: req.tenantId,
          businessId: req.owner.businessId,
          status: 'Success',
          paymentDate: { $gte: periods.todayStart, $lt: periods.tomorrowStart }
        }).select('amountMinor refunds').lean(),
        TrainerPTPayment.find({
          tenantId: req.tenantId,
          businessId: req.owner.businessId,
          status: 'Success',
          paymentDate: { $gte: periods.weekStart, $lt: periods.tomorrowStart }
        }).select('amountMinor refunds').lean(),
        TrainerPTPayment.find({
          tenantId: req.tenantId,
          businessId: req.owner.businessId,
          status: 'Success',
          paymentDate: { $gte: periods.monthStart, $lt: periods.tomorrowStart }
        }).select('amountMinor refunds').lean(),
        Expense.aggregate([
          { $match: {
            tenantId: req.tenantId,
            businessId: req.owner.businessId,
            deletedAt: null,
            archivedAt: null,
            expenseDate: { $gte: period.from, $lt: period.toExclusive }
          } },
          { $group: { _id: null, totalMinor: { $sum: '$amountMinor' } } }
        ]),
        TrainerPTPackage.find({
          tenantId: req.tenantId,
          businessId: req.owner.businessId,
          status: 'Active'
        }).select('_id totalFeeMinor').lean(),
        TrainerPTPayment.aggregate([
          { $match: { tenantId: req.tenantId, businessId: req.owner.businessId, 'refunds.0': { $exists: true } } },
          { $unwind: '$refunds' },
          { $group: { _id: '$packageId', refundedMinor: { $sum: '$refunds.amountMinor' } } }
        ])
      ]);
      const netMinor = payments => payments
        .filter(payment => payment.status === 'Success')
        .reduce((sum, payment) => sum + netPaymentMinor(payment), 0);
      const todayMinor = todayPayments.reduce((sum, payment) => sum + netPaymentMinor(payment), 0);
      const weekMinor = weekPayments.reduce((sum, payment) => sum + netPaymentMinor(payment), 0);
      const monthMinor = monthPayments.reduce((sum, payment) => sum + netPaymentMinor(payment), 0);
      const selectedMinor = netMinor(selectedPayments);
      const refundedMinor = selectedPayments
        .filter(payment => payment.status === 'Refunded')
        .reduce((sum, payment) => sum + netPaymentMinor(payment), 0);
      const packageIds = packages.map(pkg => pkg._id);
      const collected = packageIds.length
        ? await TrainerPTPayment.aggregate([
            { $match: { tenantId: req.tenantId, businessId: req.owner.businessId, packageId: { $in: packageIds }, status: 'Success' } },
            { $group: { _id: '$packageId', collectedMinor: { $sum: '$amountMinor' } } }
          ])
        : [];
      const collectedMap = new Map(collected.map(row => [String(row._id), row.collectedMinor]));
      const refundMap = new Map(refunds.map(row => [String(row._id), row.refundedMinor]));
      const pendingMinor = packages.reduce((sum, pkg) => {
        const net = Math.max(0, (collectedMap.get(String(pkg._id)) || 0) - (refundMap.get(String(pkg._id)) || 0));
        return sum + Math.max(0, (pkg.totalFeeMinor || 0) - net);
      }, 0);
      const expenses = (expenseTotals[0]?.totalMinor || 0) / 100;
      return res.json({
        success: true,
        timeZone,
        period: { from: period.from, to: period.to, period: period.period },
        financials: {
          monthlyRevenue: fromMinorUnits(selectedMinor),
          monthlyExpenses: expenses,
          monthlyProfit: fromMinorUnits(selectedMinor) - expenses,
          pendingPayments: fromMinorUnits(pendingMinor),
          pendingAmount: fromMinorUnits(pendingMinor),
          refundedPayments: fromMinorUnits(refundedMinor),
          successfulTransactionCount: selectedPayments.filter(payment => payment.status === 'Success').length,
          todayCollection: fromMinorUnits(todayMinor),
          weeklyCollection: fromMinorUnits(weekMinor),
          monthlyCollection: fromMinorUnits(monthMinor),
          weekStart: periods.weekStart,
          todayStart: periods.todayStart,
          monthStart: periods.monthStart
        }
      });
    } catch (error) {
      console.error('Personal trainer financials error:', error);
      return res.status(500).json({ success: false, message: 'Unable to load financial metrics' });
    }
  };

exports.getDashboardSessions = async (req, res) => {
    try {
      const business = await ensurePersonalTrainer(req, res);
      if (!business) return;
      const sessions = await TrainerSession.find({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        ownerId: req.owner._id,
        status: { $ne: 'Cancelled' },
        endAt: { $gte: new Date() }
      })
        .select('memberId startAt endAt title status')
        .populate('memberId', 'fullName phone memberId')
        .sort({ startAt: 1 })
        .limit(5)
        .lean();
      return res.json({ success: true, upcomingSessions: sessions.map(serializeSession) });
    } catch (error) {
      console.error('Personal trainer dashboard sessions error:', error);
      return res.status(500).json({ success: false, message: 'Unable to load upcoming sessions' });
    }
  };

exports.getDashboardExpiringPlans = async (req, res) => {
    try {
      const business = await ensurePersonalTrainer(req, res);
      if (!business) return;
      const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
      const ptWindow = getExpiringPTWindow(new Date(), timeZone);
      const packages = await TrainerPTPackage.find({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        status: 'Active',
        endDate: { $gte: ptWindow.start, $lt: ptWindow.endExclusive }
      })
        .select('memberId packageName endDate')
        .populate('memberId', 'fullName phone memberId')
        .sort({ endDate: 1 })
        .limit(100)
        .lean();
      const byMember = new Map();
      for (const pkg of packages) {
        if (!pkg.memberId) continue;
        const key = String(pkg.memberId._id);
        if (!byMember.has(key)) {
          byMember.set(key, {
            member: pkg.memberId,
            packageName: pkg.packageName,
            expiryDate: pkg.endDate,
            remainingDays: getRemainingDays(pkg.endDate, new Date(), timeZone),
            status: 'Active'
          });
        }
      }
      const expiringPlans = Array.from(byMember.values()).sort((a, b) => a.remainingDays - b.remainingDays);
      return res.json({ success: true, expiringPlans });
    } catch (error) {
      console.error('Personal trainer expiring plans error:', error);
      return res.status(500).json({ success: false, message: 'Unable to load expiring training plans' });
    }
};

exports.getDashboard = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
    const period = resolveReportPeriod({
      period: req.query.period || 'month',
      from: req.query.from,
      to: req.query.to,
      timezone: timeZone
    });
    if (!period) return res.status(400).json({ success: false, message: 'Invalid revenue date range' });
    const ptWindow = getExpiringPTWindow(new Date(), timeZone);

    const [
      totalMembers,
      activeMembers,
      successfulRevenue,
      pendingPayments,
      refundedPayments,
      transactionCount,
      expenses,
      upcomingSessions,
      expiringPackages
    ] = await Promise.all([
      Member.countDocuments({ tenantId: req.tenantId, businessId: req.owner.businessId, deletedAt: null }),
      Member.countDocuments({ tenantId: req.tenantId, businessId: req.owner.businessId, deletedAt: null, status: 'Active' }),
      Payment.aggregate([
        { $match: { tenantId: req.tenantId, businessId: req.owner.businessId, status: 'Success', paymentDate: { $gte: period.from, $lt: period.toExclusive } } },
        { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } }
      ]),
      Payment.aggregate([
        { $match: { tenantId: req.tenantId, businessId: req.owner.businessId, status: 'Pending', paymentDate: { $gte: period.from, $lt: period.toExclusive } } },
        { $group: { _id: null, total: { $sum: '$amount' } } }
      ]),
      Payment.aggregate([
        { $match: { tenantId: req.tenantId, businessId: req.owner.businessId, status: 'Refunded', paymentDate: { $gte: period.from, $lt: period.toExclusive } } },
        { $group: { _id: null, total: { $sum: '$amount' } } }
      ]),
      Payment.countDocuments({ tenantId: req.tenantId, businessId: req.owner.businessId, status: 'Success', paymentDate: { $gte: period.from, $lt: period.toExclusive } }),
      Expense.aggregate([
        { $match: { tenantId: req.tenantId, businessId: req.owner.businessId, deletedAt: null, archivedAt: null, expenseDate: { $gte: period.from, $lt: period.toExclusive } } },
        { $group: { _id: null, totalMinor: { $sum: '$amountMinor' } } }
      ]),
      TrainerSession.find({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        ownerId: req.owner._id,
        status: { $ne: 'Cancelled' },
        endAt: { $gte: new Date() }
      }).populate('memberId', 'fullName phone memberId').sort({ startAt: 1 }).limit(5).lean(),
      TrainerPTPackage.find({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        status: 'Active',
        endDate: { $gte: ptWindow.start, $lt: ptWindow.endExclusive }
      }).populate('memberId', 'fullName phone memberId').sort({ endDate: 1 }).lean()
    ]);

    const revenue = successfulRevenue[0]?.total || 0;
    const expenseTotal = (expenses[0]?.totalMinor || 0) / 100;
    const expiringByMember = new Map();
    for (const pkg of expiringPackages) {
      if (!pkg.memberId) continue;
      const memberKey = String(pkg.memberId._id);
      if (!expiringByMember.has(memberKey)) {
        expiringByMember.set(memberKey, {
          member: pkg.memberId,
          packageName: pkg.packageName,
          expiryDate: pkg.endDate,
          remainingDays: getRemainingDays(pkg.endDate, new Date(), timeZone),
          status: 'Active'
        });
      }
    }
    const expiringPlans = Array.from(expiringByMember.values())
      .sort((a, b) => a.remainingDays - b.remainingDays);

    return res.json({
      success: true,
      timeZone,
      period: { from: period.from, to: period.to, period: period.period },
      summary: {
        totalMembers,
        activeMembers,
        inactiveMembers: Math.max(0, totalMembers - activeMembers),
        monthlyRevenue: revenue,
        monthlyExpenses: expenseTotal,
        monthlyProfit: revenue - expenseTotal,
        pendingPayments: pendingPayments[0]?.total || 0,
        refundedPayments: refundedPayments[0]?.total || 0,
        successfulTransactionCount: transactionCount
      },
      upcomingSessions: upcomingSessions.map(serializeSession),
      expiringPlans
    });
  } catch (error) {
    console.error('Personal trainer dashboard error:', error);
    return res.status(500).json({ success: false, message: 'Unable to load Personal Trainer dashboard' });
  }
};

exports.listSessions = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
    const filter = { tenantId: req.tenantId, businessId: req.owner.businessId, ownerId: req.owner._id };
    if (['Scheduled', 'Completed', 'Cancelled'].includes(req.query.status)) filter.status = req.query.status;
    const search = String(req.query.search || '').trim().slice(0, 100);
    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const memberIds = await Member.find({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        deletedAt: null,
        $or: [
          { fullName: { $regex: escaped, $options: 'i' } },
          { phone: { $regex: escaped, $options: 'i' } },
          { legacyMemberId: { $regex: escaped, $options: 'i' } }
        ]
      }).distinct('_id');
      filter.memberId = { $in: memberIds };
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || ''))) {
      const date = parseLocalDateTime(req.query.date, '00:00', timeZone);
      if (!date) return res.status(400).json({ success: false, message: 'Invalid date filter' });
      const parts = getLocalDateParts(date, timeZone);
      const next = localDateTimeToUtc({ year: parts.year, month: parts.month, day: parts.day + 1 }, timeZone);
      filter.startAt = { $gte: date, $lt: next };
    }
    const sessions = await TrainerSession.find(filter)
      .populate('memberId', 'fullName phone memberId')
      .sort({ startAt: 1 }).lean();
    return res.json({ success: true, timeZone, sessions: sessions.map(serializeSession) });
  } catch (error) {
    console.error('List trainer sessions error:', error);
    return res.status(500).json({ success: false, message: 'Unable to load sessions' });
  }
};

exports.createSession = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
    const {
      memberId, title, date, startTime, endTime, notes = '',
      repeat = 'none', endDate = '', weekdays = []
    } = req.body || {};
    if (!validId(memberId)) return res.status(400).json({ success: false, message: 'Select a valid client' });
    if (!String(title || '').trim()) return res.status(400).json({ success: false, message: 'Session title is required' });
    const startAt = parseLocalDateTime(date, startTime, timeZone);
    const endAt = parseLocalDateTime(date, endTime, timeZone);
    if (!startAt || !endAt) return res.status(400).json({ success: false, message: 'Enter a valid date and time' });
    if (endAt <= startAt) return res.status(400).json({ success: false, message: 'End time must be later than start time' });
    if (!['none', 'daily', 'weekly', 'custom'].includes(repeat)) {
      return res.status(400).json({ success: false, message: 'Invalid repeat option' });
    }
    if (repeat === 'custom' && (!Array.isArray(weekdays) || !weekdays.length)) {
      return res.status(400).json({ success: false, message: 'Select at least one weekday' });
    }
    if (endDate && (!parseDateParts(endDate) || endDate < date)) {
      return res.status(400).json({ success: false, message: 'End date must be on or after the start date' });
    }
    const member = await Member.findOne({
      _id: memberId,
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      deletedAt: null
    }).select('_id').lean();
    if (!member) return res.status(404).json({ success: false, message: 'Client not found in this business' });
    const normalizedWeekdays = Array.isArray(weekdays)
      ? weekdays.map(Number).filter(day => Number.isInteger(day) && day >= 0 && day <= 6)
      : [];
    const dates = repeat === 'none'
      ? [date]
      : getScheduleDates(date, endDate, repeat, normalizedWeekdays);
    if (!dates.length) return res.status(400).json({ success: false, message: 'No valid recurring dates were found' });

    let schedule = null;
    if (repeat !== 'none') {
      schedule = await TrainerSessionSchedule.create({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        ownerId: req.owner._id,
        memberId: member._id,
        title: String(title).trim(),
        startDate: date,
        endDate: endDate || '',
        startTime,
        endTime,
        repeat,
        weekdays: normalizedWeekdays,
        timezone: timeZone,
        notes: String(notes).trim().slice(0, 2000),
        status: 'Active'
      });
    }

    const occurrences = [];
    for (const occurrenceDate of dates) {
      const occurrenceStart = parseLocalDateTime(occurrenceDate, startTime, timeZone);
      const occurrenceEnd = parseLocalDateTime(occurrenceDate, endTime, timeZone);
      if (!occurrenceStart || !occurrenceEnd || occurrenceEnd <= occurrenceStart) continue;
      const overlap = await TrainerSession.findOne({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        ownerId: req.owner._id,
        status: { $ne: 'Cancelled' },
        startAt: { $lt: occurrenceEnd },
        endAt: { $gt: occurrenceStart }
      }).lean();
      if (overlap) {
        if (schedule) await TrainerSessionSchedule.findByIdAndDelete(schedule._id);
        return res.status(409).json({ success: false, code: 'SESSION_OVERLAP', message: `This time overlaps another session on ${occurrenceDate}` });
      }
      occurrences.push({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        ownerId: req.owner._id,
        memberId: member._id,
        scheduleId: schedule ? schedule._id : null,
        title: String(title).trim(),
        startAt: occurrenceStart,
        endAt: occurrenceEnd,
        notes: String(notes).trim().slice(0, 2000),
        status: 'Scheduled'
      });
    }
    await TrainerSession.insertMany(occurrences);
    const createdIds = await TrainerSession.find({
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      ownerId: req.owner._id,
      scheduleId: schedule ? schedule._id : null,
      startAt: { $gte: startAt }
    }).sort({ startAt: 1 }).limit(dates.length).lean();
    return res.status(201).json({
      success: true,
      scheduleId: schedule ? schedule._id : null,
      sessionsCreated: createdIds.length,
      session: createdIds[0] || null
    });
  } catch (error) {
    console.error('Create trainer session error:', error);
    return res.status(500).json({ success: false, message: 'Unable to create session' });
  }
};

exports.updateSession = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    if (!validId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid session ID' });
    const session = await TrainerSession.findOne({
      _id: req.params.id,
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      ownerId: req.owner._id
    });
    if (!session) return res.status(404).json({ success: false, message: 'Session not found' });

    const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
    const next = { ...req.body };
    if (next.memberId !== undefined) {
      if (!validId(next.memberId)) return res.status(400).json({ success: false, message: 'Select a valid client' });
      const member = await Member.findOne({ _id: next.memberId, tenantId: req.tenantId, businessId: req.owner.businessId, deletedAt: null }).select('_id').lean();
      if (!member) return res.status(404).json({ success: false, message: 'Client not found in this business' });
      session.memberId = member._id;
    }
    if (next.title !== undefined) {
      if (!String(next.title).trim()) return res.status(400).json({ success: false, message: 'Session title is required' });
      session.title = String(next.title).trim();
    }
    if (next.notes !== undefined) session.notes = String(next.notes).trim().slice(0, 2000);
    if (['Scheduled', 'Completed', 'Cancelled'].includes(next.status)) {
      if (next.status === 'Completed' && session.startAt && session.endAt && session.endAt > new Date()) {
        return res.status(400).json({ success: false, message: 'A session cannot be completed before it ends' });
      }
      session.status = next.status;
    }
    if (next.date !== undefined || next.startTime !== undefined || next.endTime !== undefined) {
      const date = next.date || getLocalDateParts(session.startAt, timeZone);
      const dateString = typeof date === 'string'
        ? date
        : `${date.year}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`;
      const startParts = getLocalDateParts(session.startAt, timeZone);
      const endParts = getLocalDateParts(session.endAt, timeZone);
      const startTime = next.startTime || `${String(startParts.hour).padStart(2, '0')}:${String(startParts.minute).padStart(2, '0')}`;
      const endTime = next.endTime || `${String(endParts.hour).padStart(2, '0')}:${String(endParts.minute).padStart(2, '0')}`;
      const startAt = parseLocalDateTime(dateString, startTime, timeZone);
      const endAt = parseLocalDateTime(dateString, endTime, timeZone);
      if (!startAt || !endAt || endAt <= startAt) return res.status(400).json({ success: false, message: 'End time must be later than start time' });
      const overlap = await TrainerSession.findOne({
        _id: { $ne: session._id },
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        ownerId: req.owner._id,
        status: { $ne: 'Cancelled' },
        startAt: { $lt: endAt },
        endAt: { $gt: startAt }
      }).lean();
      if (overlap) return res.status(409).json({ success: false, code: 'SESSION_OVERLAP', message: 'This time overlaps another scheduled session' });
      session.startAt = startAt;
      session.endAt = endAt;
    }
    await session.save();
    const result = await TrainerSession.findById(session._id).populate('memberId', 'fullName phone memberId').lean();
    return res.json({ success: true, session: serializeSession(result) });
  } catch (error) {
    console.error('Update trainer session error:', error);
    return res.status(500).json({ success: false, message: 'Unable to update session' });
  }
};

exports.pauseSessionSchedule = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const schedule = await TrainerSessionSchedule.findOne({
      _id: req.params.id,
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      ownerId: req.owner._id
    });
    if (!schedule) return res.status(404).json({ success: false, message: 'Schedule not found' });
    schedule.status = 'Paused';
    await schedule.save();
    await TrainerSession.updateMany(
      { scheduleId: schedule._id, tenantId: req.tenantId, startAt: { $gte: new Date() }, status: 'Scheduled' },
      { $set: { status: 'Cancelled' } }
    );
    return res.json({ success: true, schedule });
  } catch (error) {
    console.error('Pause schedule error:', error);
    return res.status(500).json({ success: false, message: 'Unable to pause schedule' });
  }
};

exports.resumeSessionSchedule = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const schedule = await TrainerSessionSchedule.findOne({
      _id: req.params.id,
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      ownerId: req.owner._id
    });
    if (!schedule) return res.status(404).json({ success: false, message: 'Schedule not found' });
    schedule.status = 'Active';
    await schedule.save();
    await TrainerSession.updateMany(
      { scheduleId: schedule._id, tenantId: req.tenantId, startAt: { $gte: new Date() }, status: 'Cancelled' },
      { $set: { status: 'Scheduled' } }
    );
    return res.json({ success: true, schedule });
  } catch (error) {
    console.error('Resume schedule error:', error);
    return res.status(500).json({ success: false, message: 'Unable to resume schedule' });
  }
};

exports.deleteSessionSchedule = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const schedule = await TrainerSessionSchedule.findOne({
      _id: req.params.id,
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      ownerId: req.owner._id
    });
    if (!schedule) return res.status(404).json({ success: false, message: 'Schedule not found' });
    await TrainerSession.deleteMany({
      scheduleId: schedule._id,
      tenantId: req.tenantId,
      startAt: { $gte: new Date() },
      status: { $ne: 'Completed' }
    });
    schedule.status = 'Deleted';
    await schedule.save();
    return res.json({ success: true, message: 'Schedule deleted' });
  } catch (error) {
    console.error('Delete schedule error:', error);
    return res.status(500).json({ success: false, message: 'Unable to delete schedule' });
  }
};

exports.deleteSession = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    if (!validId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid session ID' });
    const deleted = await TrainerSession.findOneAndDelete({
      _id: req.params.id,
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      ownerId: req.owner._id
    });
    if (!deleted) return res.status(404).json({ success: false, message: 'Session not found' });
    return res.json({ success: true, message: 'Session deleted' });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Unable to delete session' });
  }
};

exports.listNotes = async (req, res) => {
  const business = await ensurePersonalTrainer(req, res);
  if (!business) return;
  const search = String(req.query.search || '').trim().slice(0, 100);
  const filter = { tenantId: req.tenantId, businessId: req.owner.businessId, ownerId: req.owner._id };
  if (search) {
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const expression = new RegExp(escaped, 'i');
    filter.$or = [{ title: expression }, { content: expression }];
  }
  const notes = await PersonalNote.find(filter).sort({ updatedAt: -1 }).lean();
  return res.json({ success: true, notes });
};

exports.createNote = async (req, res) => {
  const business = await ensurePersonalTrainer(req, res);
  if (!business) return;
  const title = String(req.body?.title || '').trim();
  const content = String(req.body?.content || '').trim();
  if (!title || title.length > 160) return res.status(400).json({ success: false, message: 'Title is required and must be 160 characters or fewer' });
  if (!content || content.length > 10000) return res.status(400).json({ success: false, message: 'Note content is required and must be 10,000 characters or fewer' });
  const note = await PersonalNote.create({
    tenantId: req.tenantId,
    businessId: req.owner.businessId,
    ownerId: req.owner._id,
    title,
    content
  });
  return res.status(201).json({ success: true, note });
};

exports.updateNote = async (req, res) => {
  const business = await ensurePersonalTrainer(req, res);
  if (!business) return;
  if (!validId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid note ID' });
  const note = await PersonalNote.findOne({
    _id: req.params.id,
    tenantId: req.tenantId,
    businessId: req.owner.businessId,
    ownerId: req.owner._id
  });
  if (!note) return res.status(404).json({ success: false, message: 'Note not found' });
  if (req.body?.title !== undefined) {
    note.title = String(req.body.title).trim();
    if (!note.title || note.title.length > 160) return res.status(400).json({ success: false, message: 'Title is required and must be 160 characters or fewer' });
  }
  if (req.body?.content !== undefined) {
    note.content = String(req.body.content).trim();
    if (!note.content || note.content.length > 10000) return res.status(400).json({ success: false, message: 'Note content is required and must be 10,000 characters or fewer' });
  }
  await note.save();
  return res.json({ success: true, note });
};

exports.getMemberPlanHistory = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    if (!validId(req.params.memberId)) return res.status(400).json({ success: false, message: 'Invalid client ID' });
    const member = await Member.findOne({
      _id: req.params.memberId,
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      deletedAt: null
    }).lean();
    if (!member) return res.status(404).json({ success: false, message: 'Client not found' });
    const packages = await TrainerPTPackage.find({
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      memberId: member._id
    }).sort({ startDate: -1, createdAt: -1 }).lean();
    const packageIds = packages.map(item => item._id);
    const payments = packageIds.length
      ? await TrainerPTPayment.find({
          tenantId: req.tenantId,
          businessId: req.owner.businessId,
          memberId: member._id,
          packageId: { $in: packageIds }
        }).sort({ paymentDate: -1 }).lean()
      : [];
    const paidByPackage = new Map();
    for (const payment of payments) {
      if (!['Success', 'Refunded'].includes(payment.status)) continue;
      const key = String(payment.packageId);
      paidByPackage.set(key, (paidByPackage.get(key) || 0) + netPaymentMinor(payment));
    }
    return res.json({
      success: true,
      member,
      relationship: {
        firstJoiningDate: member.joiningDate,
        associatedSinceDays: Math.max(0, Math.floor((Date.now() - new Date(member.joiningDate).getTime()) / 86400000))
      },
      plans: packages.map(pkg => {
        const paid = paidByPackage.get(String(pkg._id)) || 0;
        const paidMinor = fromMinorUnits(paid);
        const agreedMinor = pkg.totalFeeMinor || 0;
        return {
          ...pkg,
          agreedFee: fromMinorUnits(agreedMinor),
          paidAmount: paidMinor,
          remainingAmount: Math.max(0, fromMinorUnits(agreedMinor) - paidMinor),
          paymentStatus: paidMinor >= fromMinorUnits(agreedMinor) ? 'Paid' : paidMinor > 0 ? 'Partial' : 'Pending'
        };
      }),
      payments: payments.map(payment => ({
        ...payment,
        amount: fromMinorUnits(payment.amountMinor),
        refundedAmount: fromMinorUnits((payment.refunds || []).reduce((total, refund) => total + (refund.amountMinor || 0), 0))
      }))
    });
  } catch (error) {
    console.error('Get member plan history error:', error);
    return res.status(500).json({ success: false, message: 'Unable to load client history' });
  }
};

exports.renewMemberPlan = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    if (!validId(req.params.memberId)) return res.status(400).json({ success: false, message: 'Invalid client ID' });
    const member = await Member.findOne({
      _id: req.params.memberId,
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      deletedAt: null
    }).lean();
    if (!member) return res.status(404).json({ success: false, message: 'Client not found' });

    const {
      packageName, packageType, startDate, endDate, agreedFee,
      paymentOption = 'Pay Later', amountReceived = 0,
      paymentMethod = 'Cash', transactionReference = '', notes = '', requestId = ''
    } = req.body || {};
    const start = parseDateParts(startDate);
    const end = parseDateParts(endDate);
    if (!start || !end) return res.status(400).json({ success: false, message: 'Enter valid renewal dates' });
    if (endDate < startDate) return res.status(400).json({ success: false, message: 'Expiry date must be on or after the start date' });
    if (!String(packageName || '').trim()) return res.status(400).json({ success: false, message: 'New training plan is required' });
    const allowedTypes = ['Monthly', 'Quarterly', 'Half-Yearly', 'Yearly', 'One-Time Package', 'Custom Duration'];
    if (!allowedTypes.includes(packageType)) return res.status(400).json({ success: false, message: 'Select a valid training plan duration' });
    const feeMinor = toMinorUnits(agreedFee);
    if (feeMinor === null || feeMinor <= 0) return res.status(400).json({ success: false, message: 'Enter a positive agreed fee' });
    if (!['Full Payment', 'Partial Payment', 'Pay Later'].includes(paymentOption)) {
      return res.status(400).json({ success: false, message: 'Select a valid payment option' });
    }

    if (String(requestId).trim()) {
      const duplicate = await TrainerPTPackage.findOne({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        memberId: member._id,
        startDate: new Date(`${startDate}T00:00:00.000Z`)
      }).lean();
      if (duplicate) return res.status(409).json({ success: false, code: 'DUPLICATE_RENEWAL', message: 'This renewal has already been recorded' });
    }
    const pkg = await TrainerPTPackage.create({
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      memberId: member._id,
      trainerId: member.assignedTrainerId || null,
      packageName: String(packageName).trim(),
      packageType,
      startDate: new Date(`${startDate}T00:00:00.000Z`),
      endDate: new Date(`${endDate}T00:00:00.000Z`),
      totalFeeMinor: feeMinor,
      collectedAmountMinor: 0,
      paymentFrequency: 'One-Time',
      status: endDate >= new Date().toISOString().slice(0, 10) ? 'Active' : 'Expired',
      createdBy: req.owner._id
    });
    let receivedMinor = 0;
    if (paymentOption === 'Full Payment') receivedMinor = feeMinor;
    if (paymentOption === 'Partial Payment') receivedMinor = toMinorUnits(amountReceived);
    if (receivedMinor !== null && receivedMinor > 0) {
      if (receivedMinor > feeMinor) return res.status(400).json({ success: false, message: 'Amount received cannot exceed the agreed fee' });
      await TrainerPTPayment.create({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        packageId: pkg._id,
        memberId: member._id,
        trainerId: member.assignedTrainerId || null,
        amountMinor: receivedMinor,
        paymentMethod: ['Cash', 'UPI', 'Card', 'Bank Transfer', 'Other'].includes(paymentMethod) ? paymentMethod : 'Cash',
        transactionReference: String(transactionReference).trim().slice(0, 120),
        receiptNumber: makePTReceiptNumber(),
        requestId: String(requestId).trim().slice(0, 120),
        paymentDate: new Date(),
        status: 'Success',
        notes: String(notes).trim().slice(0, 1000),
        createdBy: req.owner._id
      });
    }
    pkg.collectedAmountMinor = receivedMinor;
    await pkg.save();
    return res.status(201).json({ success: true, package: pkg, collectedAmount: fromMinorUnits(receivedMinor), remainingAmount: fromMinorUnits(feeMinor - receivedMinor) });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ success: false, code: 'DUPLICATE_RENEWAL', message: 'This renewal or payment has already been recorded' });
    console.error('Renew member plan error:', error);
    return res.status(500).json({ success: false, message: 'Unable to renew client plan' });
  }
};

exports.getPTReportOverview = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
    const period = resolveReportPeriod({
      period: req.query.period || 'month',
      from: req.query.from,
      to: req.query.to,
      timezone: timeZone
    });
    if (!period) return res.status(400).json({ success: false, message: 'Invalid report date range' });
    const scoped = { tenantId: req.tenantId, businessId: req.owner.businessId };
    const [members, activeMembers, packages, payments, expenses, completedSessions, upcomingSessions] = await Promise.all([
      Member.countDocuments({ ...scoped, deletedAt: null }),
      Member.countDocuments({ ...scoped, deletedAt: null, status: 'Active' }),
      TrainerPTPackage.find({ ...scoped, status: { $ne: 'Cancelled' } }).populate('memberId', 'fullName phone memberId').lean(),
      TrainerPTPayment.find({ ...scoped, paymentDate: { $gte: period.from, $lt: period.toExclusive } }).populate('memberId', 'fullName phone memberId').populate('packageId', 'packageName').lean(),
      Expense.aggregate([{ $match: { ...scoped, deletedAt: null, archivedAt: null, expenseDate: { $gte: period.from, $lt: period.toExclusive } } }, { $group: { _id: null, totalMinor: { $sum: '$amountMinor' } } }]),
      TrainerSession.countDocuments({ ...scoped, ownerId: req.owner._id, status: 'Completed', startAt: { $gte: period.from, $lt: period.toExclusive } }),
      TrainerSession.countDocuments({ ...scoped, ownerId: req.owner._id, status: 'Scheduled', startAt: { $gte: period.from, $lt: period.toExclusive } })
    ]);
    const successfulMinor = payments
      .filter(payment => payment.status === 'Success')
      .reduce((sum, payment) => sum + netPaymentMinor(payment), 0);
    const pendingPlanMinor = packages
      .filter(pkg => pkg.status === 'Active')
      .reduce((sum, pkg) => sum + Math.max(0, (pkg.totalFeeMinor || 0) - (pkg.collectedAmountMinor || 0)), 0);
    const expenseMinor = (expenses[0]?.totalMinor || 0);
    const planRecords = packages.map(pkg => {
      const member = pkg.memberId && typeof pkg.memberId === 'object' ? pkg.memberId : null;
      return {
        _id: pkg._id,
        clientName: member?.fullName || '',
        memberId: member?.memberId || '',
        phone: member?.phone || '',
        planName: pkg.packageName,
        agreedFee: fromMinorUnits(pkg.totalFeeMinor || 0),
        startDate: pkg.startDate,
        expiryDate: pkg.endDate,
        status: pkg.status
      };
    });
    const paymentRecords = payments.map(payment => ({
      _id: payment._id,
      memberName: payment.memberId?.fullName || '',
      memberId: payment.memberId?.memberId || '',
      phone: payment.memberId?.phone || '',
      planName: payment.packageId?.packageName || '',
      amount: fromMinorUnits(payment.amountMinor),
      paymentMethod: payment.paymentMethod,
      paymentDate: payment.paymentDate,
      status: payment.status,
      transactionId: payment.transactionReference || ''
    }));
    return res.json({
      success: true,
      period: { from: period.from, to: period.to, period: period.period },
      summary: {
        totalClients: members,
        activeClients: activeMembers,
        inactiveClients: Math.max(0, members - activeMembers),
        totalRevenue: fromMinorUnits(successfulMinor),
        netCollection: fromMinorUnits(successfulMinor),
        pendingFees: fromMinorUnits(pendingPlanMinor),
        expenseTotal: fromMinorUnits(expenseMinor),
        estimatedProfit: fromMinorUnits(successfulMinor) - fromMinorUnits(expenseMinor),
        completedSessions,
        upcomingSessions,
        planCount: packages.length
      },
      capabilities: { pdf: true, excel: true, csv: true, print: true },
      records: {
        plans: planRecords,
        payments: paymentRecords
      }
    });
  } catch (error) {
    console.error('PT report overview error:', error);
    return res.status(500).json({ success: false, message: 'Unable to generate Personal Trainer reports' });
  }
};

exports.getPTPaymentOverview = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
    const period = resolveReportPeriod({
      period: req.query.period || 'month',
      from: req.query.from,
      to: req.query.to,
      timezone: timeZone
    });
    if (!period) return res.status(400).json({ success: false, message: 'Invalid payment date range' });

    const scoped = { tenantId: req.tenantId, businessId: req.owner.businessId };
    const [payments, packages] = await Promise.all([
      TrainerPTPayment.find({
        ...scoped,
        paymentDate: { $gte: period.from, $lt: period.toExclusive }
      }).populate('memberId', 'fullName phone memberId').populate('packageId', 'packageName').sort({ paymentDate: -1 }).lean(),
      TrainerPTPackage.find({ ...scoped, status: { $ne: 'Cancelled' } })
        .select('_id memberId packageName totalFeeMinor collectedAmountMinor status')
        .lean()
    ]);
    const packageIds = packages.map(pkg => pkg._id);
    const allSuccessful = packageIds.length
      ? await TrainerPTPayment.aggregate([
          { $match: { ...scoped, packageId: { $in: packageIds }, status: 'Success' } },
          { $group: { _id: '$packageId', collectedMinor: { $sum: '$amountMinor' } } }
        ])
      : [];
    const refunded = packageIds.length
      ? await TrainerPTPayment.aggregate([
          { $match: { ...scoped, packageId: { $in: packageIds }, 'refunds.0': { $exists: true } } },
          { $unwind: '$refunds' },
          { $group: { _id: '$packageId', refundedMinor: { $sum: '$refunds.amountMinor' } } }
        ])
      : [];
    const collectedMap = new Map(allSuccessful.map(row => [String(row._id), row.collectedMinor]));
    const refundMap = new Map(refunded.map(row => [String(row._id), row.refundedMinor]));
    let outstandingMinor = 0;
    for (const pkg of packages) {
      if (pkg.status !== 'Active') continue;
      const netMinor = Math.max(0, (collectedMap.get(String(pkg._id)) || 0) - (refundMap.get(String(pkg._id)) || 0));
      outstandingMinor += Math.max(0, (pkg.totalFeeMinor || 0) - netMinor);
    }
    const successMinor = payments
      .filter(payment => payment.status === 'Success')
      .reduce((sum, payment) => sum + netPaymentMinor(payment), 0);
    const pendingCount = payments.filter(payment => payment.status === 'Pending').length;
    return res.json({
      success: true,
      period: { from: period.from, to: period.to, period: period.period },
      summary: {
        personalTrainingCollection: fromMinorUnits(successMinor),
        totalTransactions: payments.length,
        pendingTransactions: pendingCount,
        outstandingFees: fromMinorUnits(outstandingMinor)
      },
      payments: payments.map(payment => ({
        ...payment,
        amount: fromMinorUnits(payment.amountMinor),
        refundedAmount: fromMinorUnits((payment.refunds || []).reduce((sum, refund) => sum + (refund.amountMinor || 0), 0)),
        memberName: payment.memberId?.fullName || 'Member unavailable',
        memberPhone: payment.memberId?.phone || '',
        planName: payment.packageId?.packageName || 'Personal Training'
      }))
    });
  } catch (error) {
    console.error('PT payment overview error:', error);
    return res.status(500).json({ success: false, message: 'Unable to load Personal Training payment overview' });
  }
};

exports.getPTPaymentReceipt = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    if (!validId(req.params.paymentId)) return res.status(400).json({ success: false, message: 'Invalid payment ID' });
    const payment = await TrainerPTPayment.findOne({
      _id: req.params.paymentId,
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      status: { $in: ['Success', 'Refunded'] }
    }).populate('memberId', 'fullName phone memberId').populate('packageId', 'packageName totalFeeMinor').lean();
    if (!payment) return res.status(404).json({ success: false, message: 'Personal Training receipt not found' });
    const allPayments = await TrainerPTPayment.find({
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      packageId: payment.packageId._id,
      status: 'Success'
    }).select('amountMinor refunds').lean();
    const collectedMinor = allPayments.reduce((sum, record) => sum + netPaymentMinor(record), 0);
    const agreedMinor = payment.packageId.totalFeeMinor || 0;
    const receiptNumber = payment.receiptNumber || makePTReceiptNumber();
    if (!payment.receiptNumber) {
      await TrainerPTPayment.updateOne({ _id: payment._id }, { $set: { receiptNumber } });
    }
    const businessDetails = await Business.findById(req.tenantId).select('businessName phone email address logoUrl').lean();
    return res.json({
      success: true,
      receipt: {
        receiptNumber,
        receiptDate: payment.createdAt || payment.paymentDate,
        business: businessDetails || {},
        trainerName: req.owner.name || 'Personal Trainer',
        member: payment.memberId ? {
          id: String(payment.memberId._id),
          memberId: payment.memberId.memberId || '',
          fullName: payment.memberId.fullName,
          phone: payment.memberId.phone
        } : null,
        plan: {
          id: String(payment.packageId._id),
          name: payment.packageId.packageName,
          agreedFee: fromMinorUnits(agreedMinor)
        },
        payment: {
          transactionId: payment.transactionReference || '',
          amountReceived: fromMinorUnits(payment.amountMinor),
          totalCollected: fromMinorUnits(collectedMinor),
          remainingBalance: fromMinorUnits(Math.max(0, agreedMinor - collectedMinor)),
          paymentMethod: payment.paymentMethod,
          paymentDate: payment.paymentDate,
          status: payment.status,
          notes: payment.notes || ''
        }
      }
    });
  } catch (error) {
    console.error('Get PT payment receipt error:', error);
    return res.status(500).json({ success: false, message: 'Unable to load Personal Training receipt' });
  }
};

exports.getPTEligibleMembers = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const search = String(req.query.search || '').trim().slice(0, 100);
    const [packages, successful, refunded] = await Promise.all([
      TrainerPTPackage.find({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        status: 'Active'
      }).populate('memberId', 'fullName phone memberId').lean(),
      TrainerPTPayment.aggregate([
        { $match: { tenantId: req.tenantId, businessId: req.owner.businessId, status: 'Success' } },
        { $group: { _id: '$packageId', collectedMinor: { $sum: '$amountMinor' } } }
      ]),
      TrainerPTPayment.aggregate([
        { $match: { tenantId: req.tenantId, businessId: req.owner.businessId, 'refunds.0': { $exists: true } } },
        { $unwind: '$refunds' },
        { $group: { _id: '$packageId', refundedMinor: { $sum: '$refunds.amountMinor' } } }
      ])
    ]);
    const collectedMap = new Map(successful.map(row => [String(row._id), row.collectedMinor]));
    const refundMap = new Map(refunded.map(row => [String(row._id), row.refundedMinor]));
    const memberMap = new Map();
    for (const pkg of packages) {
      if (!pkg.memberId) continue;
      const netMinor = Math.max(0, (collectedMap.get(String(pkg._id)) || 0) - (refundMap.get(String(pkg._id)) || 0));
      const pendingMinor = Math.max(0, (pkg.totalFeeMinor || 0) - netMinor);
      if (pendingMinor <= 0) continue;
      const memberId = String(pkg.memberId._id);
      const searchable = `${pkg.memberId.fullName} ${pkg.memberId.phone} ${pkg.memberId.memberId || memberId}`.toLowerCase();
      if (search && !searchable.includes(search.toLowerCase())) continue;
      if (!memberMap.has(memberId)) {
        memberMap.set(memberId, {
          _id: memberId,
          fullName: pkg.memberId.fullName,
          phone: pkg.memberId.phone,
          totalFee: 0,
          alreadyPaid: 0,
          pendingAmount: 0,
          ptPackages: []
        });
      }
      const member = memberMap.get(memberId);
      member.totalFee += (pkg.totalFeeMinor || 0) / 100;
      member.alreadyPaid += netMinor / 100;
      member.pendingAmount += pendingMinor / 100;
      member.ptPackages.push({
        _id: pkg._id,
        packageName: pkg.packageName,
        totalFee: (pkg.totalFeeMinor || 0) / 100,
        alreadyPaid: netMinor / 100,
        pendingAmount: pendingMinor / 100
      });
    }
    return res.json({ success: true, members: Array.from(memberMap.values()).sort((a, b) => a.fullName.localeCompare(b.fullName)) });
  } catch (error) {
    console.error('PT eligible members error:', error);
    return res.status(500).json({ success: false, message: 'Unable to load pending Personal Training fees' });
  }
};

exports.deleteNote = async (req, res) => {
  const business = await ensurePersonalTrainer(req, res);
  if (!business) return;
  if (!validId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid note ID' });
  const deleted = await PersonalNote.findOneAndDelete({
    _id: req.params.id,
    tenantId: req.tenantId,
    businessId: req.owner.businessId,
    ownerId: req.owner._id
  });
  if (!deleted) return res.status(404).json({ success: false, message: 'Note not found' });
  return res.json({ success: true, message: 'Note deleted' });
};

const hashPublicToken = token => crypto.createHash('sha256').update(String(token)).digest('hex');
const makePTReceiptNumber = () => `SS-PT-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
const publicFeedbackSubmissions = new Map();

exports.getFeedbackSettings = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    let settings = await FeedbackSettings.findOne({
      tenantId: req.tenantId,
      businessId: req.owner.businessId
    }).select('+publicToken').lean();
    if (!settings) {
      const token = crypto.randomBytes(24).toString('base64url');
      settings = await FeedbackSettings.create({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        tokenHash: hashPublicToken(token),
        publicToken: token,
        active: true,
        createdBy: req.owner._id
      });
      settings = settings.toObject();
      settings.publicToken = token;
    }
    const publicToken = settings.publicToken || null;
    const url = publicToken
      ? `${config.frontendUrl.replace(/\/$/, '')}/feedback/${encodeURIComponent(publicToken)}`
      : null;
    return res.json({
      success: true,
      feedbackUrl: url,
      tokenReady: Boolean(url),
      active: settings.active !== false
    });
  } catch (error) {
    console.error('Get feedback settings error:', error);
    return res.status(500).json({ success: false, message: 'Unable to load feedback settings' });
  }
};

exports.regenerateFeedbackToken = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const token = crypto.randomBytes(24).toString('base64url');
    await FeedbackSettings.findOneAndUpdate(
      { tenantId: req.tenantId, businessId: req.owner.businessId },
      {
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        tokenHash: hashPublicToken(token),
        publicToken: token,
        active: true,
        createdBy: req.owner._id
      },
      { upsert: true, new: true }
    );
    return res.json({
      success: true,
      feedbackUrl: `${config.frontendUrl.replace(/\/$/, '')}/feedback/${encodeURIComponent(token)}`
    });
  } catch (error) {
    console.error('Regenerate feedback token error:', error);
    return res.status(500).json({ success: false, message: 'Unable to regenerate feedback URL' });
  }
};

exports.listFeedback = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const search = String(req.query.search || '').trim().slice(0, 100);
    const filter = { tenantId: req.tenantId, businessId: req.owner.businessId };
    if (search) {
      const safe = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { clientName: { $regex: safe, $options: 'i' } },
        { message: { $regex: safe, $options: 'i' } }
      ];
    }
    const feedback = await Feedback.find(filter).sort({ createdAt: -1 }).limit(500).lean();
    return res.json({
      success: true,
      feedback,
      total: await Feedback.countDocuments({ tenantId: req.tenantId, businessId: req.owner.businessId })
    });
  } catch (error) {
    console.error('List feedback error:', error);
    return res.status(500).json({ success: false, message: 'Unable to load feedback' });
  }
};

exports.deleteFeedback = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    if (!validId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid feedback ID' });
    const deleted = await Feedback.findOneAndDelete({
      _id: req.params.id,
      tenantId: req.tenantId,
      businessId: req.owner.businessId
    });
    if (!deleted) return res.status(404).json({ success: false, message: 'Feedback not found' });
    return res.json({ success: true, message: 'Feedback deleted permanently' });
  } catch (error) {
    console.error('Delete feedback error:', error);
    return res.status(500).json({ success: false, message: 'Unable to delete feedback' });
  }
};

exports.getPublicFeedbackForm = async (req, res) => {
  const token = String(req.params.token || '').trim();
  if (!token || token.length > 128) return res.status(404).json({ success: false, message: 'Feedback form not found' });
  const settings = await FeedbackSettings.findOne({ tokenHash: hashPublicToken(token), active: true })
    .select('tenantId businessId')
    .lean();
  if (!settings) return res.status(404).json({ success: false, message: 'Feedback form not found or has been revoked' });
  const business = await Business.findOne({
    _id: settings.businessId,
    tenantId: settings.tenantId,
    businessType: 'Personal Trainer'
  }).select('businessName').lean();
  if (!business) return res.status(404).json({ success: false, message: 'Feedback form not found' });
  return res.json({ success: true, businessName: business.businessName || 'Personal Trainer' });
};

exports.submitPublicFeedback = async (req, res) => {
  try {
    const token = String(req.params.token || '').trim();
    if (!token || token.length > 128) return res.status(404).json({ success: false, message: 'Feedback form not found' });
    const settings = await FeedbackSettings.findOne({ tokenHash: hashPublicToken(token), active: true })
      .select('tenantId businessId')
      .lean();
    if (!settings) return res.status(404).json({ success: false, message: 'Feedback form not found or has been revoked' });
    const clientName = String(req.body?.clientName || '').trim();
    const phone = String(req.body?.phone || '').trim();
    const rating = Number(req.body?.rating);
    const message = String(req.body?.message || '').trim();
    if (!clientName || clientName.length > 120) return res.status(400).json({ success: false, message: 'Enter a valid client name' });
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return res.status(400).json({ success: false, message: 'Select a rating from 1 to 5' });
    if (!message || message.length > 3000) return res.status(400).json({ success: false, message: 'Enter feedback between 1 and 3000 characters' });
    const ip = String(req.ip || req.socket?.remoteAddress || 'unknown');
    const ipHash = crypto.createHash('sha256').update(ip).digest('hex');
    const rateKey = `${ipHash}:${settings.businessId}`;
    const now = Date.now();
    const previous = publicFeedbackSubmissions.get(rateKey);
    if (previous && now - previous < 60 * 1000) {
      return res.status(429).json({ success: false, message: 'Please wait before submitting another feedback response' });
    }
    publicFeedbackSubmissions.set(rateKey, now);
    await Feedback.create({
      tenantId: settings.tenantId,
      businessId: settings.businessId,
      clientName,
      phone: phone.slice(0, 30),
      rating,
      message,
      sourceIpHash: ipHash
    });
    return res.status(201).json({ success: true, message: 'Thank you for your feedback' });
  } catch (error) {
    console.error('Submit public feedback error:', error);
    return res.status(500).json({ success: false, message: 'Unable to submit feedback' });
  }
};
