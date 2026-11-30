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
const TrainerAssignment = require('../models/TrainerAssignment');
const Attendance = require('../models/Attendance');
const FeedbackSettings = require('../models/FeedbackSettings');
const Feedback = require('../models/Feedback');
const TrainerMonthlyDue = require('../models/TrainerMonthlyDue');
const { isValidTimeZone, DEFAULT_TIME_ZONE } = require('../utils/membershipExpiry');
const { localDateTimeToUtc, getLocalDateParts } = require('../utils/dashboardPeriods');
const { getDashboardPeriods } = require('../utils/dashboardPeriods');
const { resolveReportPeriod } = require('../utils/reportPeriods');
const { getExpiringPTWindow, getRemainingDays } = require('../utils/expiringPTClients');
const config = require('../config/env');
const { toMinorUnits, fromMinorUnits } = require('../utils/currency');
const { netPaymentMinor } = require('../utils/trainerFinance');
const {
  createPTReceiptSnapshot,
  serializePTReceiptSnapshot,
  sumNetSuccessfulPTPayments
} = require('../utils/trainerPTReceipt');

const monthlyDueSyncs = new Map();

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

const synchronizePersonalTrainerMonthlyDues = (req, timeZone, frequencyOnly = false) => {
  const syncKey = `${req.tenantId}:${req.owner.businessId}:${frequencyOnly ? 'frequency' : 'all-monthly'}`;
  const inFlight = monthlyDueSyncs.get(syncKey);
  if (inFlight) return inFlight;

  const sync = async () => {
  const now = new Date();
  const nowParts = getLocalDateParts(now, timeZone);
  const packageFilter = frequencyOnly
    ? {
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        status: { $in: ['Active', 'Expired'] },
        paymentFrequency: 'Monthly'
      }
    : {
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        status: { $ne: 'Cancelled' },
        $or: [{ paymentFrequency: 'Monthly' }, { packageType: 'Monthly' }]
      };
  const packages = await TrainerPTPackage.find(packageFilter)
    .select('_id memberId startDate endDate totalFeeMinor status').lean();
  const operations = [];
  for (const pkg of packages) {
    if (!pkg.memberId || !pkg.startDate || (frequencyOnly && !pkg.totalFeeMinor)) continue;
    const start = getLocalDateParts(new Date(pkg.startDate), timeZone);
    const endLimit = pkg.status === 'Expired' && pkg.endDate
      ? getLocalDateParts(new Date(pkg.endDate), timeZone)
      : nowParts;
    let year = start.year;
    let month = start.month;
    while (year < endLimit.year || (year === endLimit.year && month <= endLimit.month)) {
      const dueDate = localDateTimeToUtc({ year, month, day: 1 }, timeZone);
      operations.push({
        updateOne: {
          filter: {
            tenantId: req.tenantId,
            businessId: req.owner.businessId,
            memberId: pkg.memberId,
            packageId: pkg._id,
            billingYear: year,
            billingMonth: month
          },
          update: {
            $setOnInsert: {
              tenantId: req.tenantId,
              businessId: req.owner.businessId,
              trainerId: req.owner._id,
              memberId: pkg.memberId,
              packageId: pkg._id,
              billingMonth: month,
              billingYear: year,
              dueDate,
              agreedFeeMinor: pkg.totalFeeMinor || 0,
              confirmedPaidMinor: 0,
              remainingMinor: pkg.totalFeeMinor || 0,
              status: 'UNPAID'
            }
          },
          upsert: true
        }
      });
      month += 1;
      if (month > 12) { month = 1; year += 1; }
    }
  }
  let created = 0;
  for (let offset = 0; offset < operations.length; offset += 500) {
    const result = await TrainerMonthlyDue.bulkWrite(
      operations.slice(offset, offset + 500),
      { ordered: false }
    );
    created += result.upsertedCount || 0;
  }
  return created;
  };
  const syncPromise = sync().finally(() => {
    if (monthlyDueSyncs.get(syncKey) === syncPromise) monthlyDueSyncs.delete(syncKey);
  });
  monthlyDueSyncs.set(syncKey, syncPromise);
  return syncPromise;
};

const getPTPendingBalanceMinor = async (tenantId, businessId) => {
  const [result] = await TrainerMonthlyDue.aggregate([
    {
      $match: {
        tenantId,
        businessId,
        status: { $ne: 'PAID' },
        remainingMinor: { $gt: 0 }
      }
    },
    {
      $group: {
        _id: null,
        pendingMinor: {
          $sum: '$remainingMinor'
        }
      }
    }
  ]);
  return result?.pendingMinor || 0;
};

exports.searchPTMembersForAttendance = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const query = String(req.query.query || '').trim().slice(0, 100);
    if (!query) return res.json({ success: true, members: [] });
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const [packageMemberIds, assignedMemberIds] = await Promise.all([
      TrainerPTPackage.find({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        status: { $ne: 'Cancelled' }
      }).distinct('memberId'),
      TrainerAssignment.find({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        status: 'Active'
      }).distinct('memberId')
    ]);
    const ownedMemberIds = [...new Set([
      ...packageMemberIds.map(String),
      ...assignedMemberIds.map(String)
    ])].map(id => new mongoose.Types.ObjectId(id));
    const filter = {
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      deletedAt: null,
      _id: { $in: ownedMemberIds },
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
    const [ownsPackage, ownsAssignment] = await Promise.all([
      TrainerPTPackage.exists({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        memberId: member._id,
        status: { $ne: 'Cancelled' }
      }),
      TrainerAssignment.exists({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        memberId: member._id,
        status: 'Active'
      })
    ]);
    if (!ownsPackage && !ownsAssignment) {
      return res.status(404).json({ success: false, message: 'Client not found in this Personal Trainer account' });
    }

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
    }).select('attendanceDate checkIn checkOut durationMinutes status attendanceType')
      .sort({ attendanceDate: 1, checkIn: 1 })
      .lean();

    const byDate = new Map();
    for (const row of attendance) {
      const reference = row.attendanceDate || row.checkIn;
      if (!reference) continue;
      const parts = getLocalDateParts(new Date(reference), timeZone);
      const key = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
      const existing = byDate.get(key);
      if (!existing || (row.checkIn && (!existing.checkIn || new Date(row.checkIn) < new Date(existing.checkIn)))) {
        byDate.set(key, row);
      }
    }

    const nowParts = getLocalDateParts(new Date(), timeZone);
    const todayKey = `${nowParts.year}-${String(nowParts.month).padStart(2, '0')}-${String(nowParts.day).padStart(2, '0')}`;
    const daily = [];
    let presentDays = 0;
    let absentDays = 0;
    let halfDays = 0;
    let eligibleWorkingDays = 0;
    let presentEquivalent = 0;
    let totalWorkingMinutes = 0;
    let totalAttendanceRecords = 0;

    for (const [key, record] of byDate) {
      if (record) totalAttendanceRecords += 1;
      const future = key > todayKey;
      const status = record.status || 'Present';
      const summaryStatus = status === 'Late' ? 'Present' : status === 'Leave' ? 'Approved Leave' : status;
      let workingMinutes = 0;
      if (record?.checkIn) {
        const checkIn = new Date(record.checkIn);
        const checkOut = record.checkOut ? new Date(record.checkOut) : null;
        if (checkOut && checkOut >= checkIn) workingMinutes = Math.floor((checkOut - checkIn) / 60000);
        totalWorkingMinutes += workingMinutes;
      }
      if (!future && member.status === 'Active') {
        if (summaryStatus === 'Present') {
          eligibleWorkingDays += 1;
          presentEquivalent += 1;
          presentDays += 1;
        } else if (summaryStatus === 'Half Day') {
          eligibleWorkingDays += 1;
          presentEquivalent += 0.5;
          halfDays += 1;
        } else if (summaryStatus === 'Absent') {
          eligibleWorkingDays += 1;
          absentDays += 1;
        } else if (summaryStatus === 'Approved Leave') {
          // Leave remains outside the existing percentage denominator.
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
    daily.sort((left, right) => left.date.localeCompare(right.date));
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
      const [result] = await Member.aggregate([
        { $match: { tenantId: req.tenantId, businessId: req.owner.businessId, deletedAt: null } },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            active: { $sum: { $cond: [{ $eq: ['$status', 'Active'] }, 1, 0] } }
          }
        }
      ]);
      return res.json({
        success: true,
        summary: {
          totalMembers: result?.total || 0,
          activeMembers: result?.active || 0,
          inactiveMembers: Math.max(0, (result?.total || 0) - (result?.active || 0))
        }
      });
    } catch (error) {
      console.error('Personal trainer summary error:', error);
      return res.status(500).json({ success: false, message: 'Unable to load member summary' });
    }
  };

exports.getDashboardAttendanceSummary = async (req, res) => {
    try {
      const business = await ensurePersonalTrainer(req, res);
      if (!business) return;
      const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
      const periods = getDashboardPeriods(new Date(), timeZone);
      const [todayAttendance] = await Attendance.aggregate([
        {
          $match: {
            tenantId: req.tenantId,
            businessId: req.owner.businessId,
            subjectType: 'Member',
            memberId: { $ne: null },
            attendanceDate: { $gte: periods.todayStart, $lt: periods.tomorrowStart }
          }
        },
        { $group: { _id: '$memberId' } },
        { $count: 'checkedIn' }
      ]);
      return res.json({
        success: true,
        todayAttendance: todayAttendance?.checkedIn || 0
      });
    } catch (error) {
      console.error('Personal trainer dashboard attendance summary error:', error);
      return res.status(500).json({ success: false, message: 'Unable to load attendance summary' });
    }
  };

exports.getDashboardFinancials = async (req, res) => {
    try {
      const business = await ensurePersonalTrainer(req, res);
      if (!business) return;
      const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
      const includePending = req.query.includePending !== 'false';
      const period = resolveReportPeriod({
        period: req.query.period || 'month',
        from: req.query.from,
        to: req.query.to,
        timezone: timeZone
      });
      if (!period) return res.status(400).json({ success: false, message: 'Invalid revenue date range' });

      const periods = getDashboardPeriods(new Date(), timeZone);
      const paymentFrom = new Date(Math.min(
        period.from.getTime(),
        periods.todayStart.getTime(),
        periods.weekStart.getTime(),
        periods.monthStart.getTime()
      ));
      const paymentTo = new Date(Math.max(period.toExclusive.getTime(), periods.tomorrowStart.getTime()));
      const [paymentTotals, expenseTotals, pendingMinor] = await Promise.all([
        TrainerPTPayment.aggregate([
          { $match: {
            tenantId: req.tenantId,
            businessId: req.owner.businessId,
            status: { $in: ['Success', 'Refunded'] },
            paymentDate: { $gte: paymentFrom, $lt: paymentTo }
          } },
          {
            $addFields: {
              netAmountMinor: {
                $max: [
                  0,
                  { $subtract: ['$amountMinor', { $sum: { $ifNull: ['$refunds.amountMinor', []] } }] }
                ]
              }
            }
          },
          {
            $group: {
              _id: null,
              selectedCollectedMinor: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        { $eq: ['$status', 'Success'] },
                        { $gte: ['$paymentDate', period.from] },
                        { $lt: ['$paymentDate', period.toExclusive] }
                      ]
                    },
                    '$netAmountMinor',
                    0
                  ]
                }
              },
              selectedRefundedMinor: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        { $eq: ['$status', 'Refunded'] },
                        { $gte: ['$paymentDate', period.from] },
                        { $lt: ['$paymentDate', period.toExclusive] }
                      ]
                    },
                    '$netAmountMinor',
                    0
                  ]
                }
              },
              selectedTransactionCount: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        { $eq: ['$status', 'Success'] },
                        { $gte: ['$paymentDate', period.from] },
                        { $lt: ['$paymentDate', period.toExclusive] }
                      ]
                    },
                    1,
                    0
                  ]
                }
              },
              todayMinor: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        { $eq: ['$status', 'Success'] },
                        { $gte: ['$paymentDate', periods.todayStart] },
                        { $lt: ['$paymentDate', periods.tomorrowStart] }
                      ]
                    },
                    '$netAmountMinor',
                    0
                  ]
                }
              },
              weekMinor: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        { $eq: ['$status', 'Success'] },
                        { $gte: ['$paymentDate', periods.weekStart] },
                        { $lt: ['$paymentDate', periods.tomorrowStart] }
                      ]
                    },
                    '$netAmountMinor',
                    0
                  ]
                }
              },
              monthMinor: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        { $eq: ['$status', 'Success'] },
                        { $gte: ['$paymentDate', periods.monthStart] },
                        { $lt: ['$paymentDate', periods.tomorrowStart] }
                      ]
                    },
                    '$netAmountMinor',
                    0
                  ]
                }
              }
            }
          }
        ]),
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
        includePending
          ? getPTPendingBalanceMinor(req.tenantId, req.owner.businessId)
          : Promise.resolve(null)
      ]);
      const totals = paymentTotals[0] || {};
      const expenses = (expenseTotals[0]?.totalMinor || 0) / 100;
      return res.json({
        success: true,
        timeZone,
        period: { from: period.from, to: period.to, period: period.period },
        financials: {
          monthlyRevenue: fromMinorUnits(totals.selectedCollectedMinor || 0),
          monthlyExpenses: expenses,
          monthlyProfit: fromMinorUnits(totals.selectedCollectedMinor || 0) - expenses,
          ...(includePending ? {
            pendingPayments: fromMinorUnits(pendingMinor),
            pendingAmount: fromMinorUnits(pendingMinor)
          } : {}),
          refundedPayments: fromMinorUnits(totals.selectedRefundedMinor || 0),
          successfulTransactionCount: totals.selectedTransactionCount || 0,
          todayCollection: fromMinorUnits(totals.todayMinor || 0),
          weeklyCollection: fromMinorUnits(totals.weekMinor || 0),
          monthlyCollection: fromMinorUnits(totals.monthMinor || 0),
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
      const now = new Date();
      const todayStart = getLocalDateParts(now, timeZone);
      const todayUtc = localDateTimeToUtc({ year: todayStart.year, month: todayStart.month, day: todayStart.day }, timeZone);
      const tomorrowUtc = addUtcDays(todayUtc, 1);
      const isViewAll = String(req.query.viewAll || '').toLowerCase() === 'true';
      const statusFilter = String(req.query.status || '').trim();
      const expiryFilter = String(req.query.expiry || '').trim();
      const search = String(req.query.search || '').trim().slice(0, 100);
      const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
      const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit, 10) || 10));

      const packageFilter = {
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        status: { $ne: 'Cancelled' },
        endDate: { $type: 'date' }
      };
      if (!isViewAll) {
        packageFilter.status = 'Active';
        packageFilter.endDate = { $gte: ptWindow.start, $lt: ptWindow.endExclusive };
      } else if (statusFilter && ['Active', 'Expired'].includes(statusFilter)) {
        packageFilter.status = statusFilter;
      }
      if (isViewAll && expiryFilter) {
        const parts = parseDateParts(expiryFilter);
        if (!parts) return res.status(400).json({ success: false, message: 'Select a valid expiry date' });
        const from = localDateTimeToUtc(parts, timeZone);
        packageFilter.endDate = { $gte: from, $lt: addUtcDays(from, 1) };
      }

      if (isViewAll) {
        const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const [planResult, summaryResult] = await Promise.all([
          TrainerPTPackage.aggregate([
            { $match: packageFilter },
            { $project: { _id: 1, memberId: 1, packageName: 1, endDate: 1, totalFeeMinor: 1, status: 1 } },
            {
              $lookup: {
                from: Member.collection.name,
                let: { memberId: '$memberId' },
                pipeline: [
                  {
                    $match: {
                      tenantId: req.tenantId,
                      businessId: req.owner.businessId,
                      deletedAt: null,
                      $expr: { $eq: ['$_id', '$$memberId'] }
                    }
                  },
                  { $project: { fullName: 1, phone: 1, legacyMemberId: 1 } }
                ],
                as: 'member'
              }
            },
            { $unwind: '$member' },
            ...(search ? [{
              $match: {
                $or: [
                  { 'member.fullName': { $regex: escaped, $options: 'i' } },
                  { 'member.phone': { $regex: escaped, $options: 'i' } },
                  { 'member.legacyMemberId': { $regex: escaped, $options: 'i' } },
                  { packageName: { $regex: escaped, $options: 'i' } }
                ]
              }
            }] : []),
            {
              $facet: {
                data: [
                  { $sort: { endDate: 1, _id: 1 } },
                  { $skip: (page - 1) * limit },
                  { $limit: limit },
                  {
                    $lookup: {
                      from: TrainerPTPayment.collection.name,
                      let: { packageId: '$_id' },
                      pipeline: [
                        {
                          $match: {
                            tenantId: req.tenantId,
                            businessId: req.owner.businessId,
                            status: { $in: ['Success', 'Refunded'] },
                            $expr: { $eq: ['$packageId', '$$packageId'] }
                          }
                        },
                        { $project: { amountMinor: 1, 'refunds.amountMinor': 1 } },
                        {
                          $addFields: {
                            netAmountMinor: {
                              $max: [
                                0,
                                {
                                  $subtract: [
                                    '$amountMinor',
                                    { $sum: { $ifNull: ['$refunds.amountMinor', []] } }
                                  ]
                                }
                              ]
                            }
                          }
                        },
                        { $group: { _id: null, paidMinor: { $sum: '$netAmountMinor' } } }
                      ],
                      as: 'paymentSummary'
                    }
                  },
                  {
                    $project: {
                      packageName: 1,
                      endDate: 1,
                      totalFeeMinor: 1,
                      status: 1,
                      member: 1,
                      paidMinor: {
                        $ifNull: [{ $arrayElemAt: ['$paymentSummary.paidMinor', 0] }, 0]
                      }
                    }
                  }
                ],
                metadata: [{ $count: 'total' }]
              }
            }
          ]),
          TrainerPTPackage.aggregate([
            {
              $match: {
                tenantId: req.tenantId,
                businessId: req.owner.businessId,
                status: { $ne: 'Cancelled' },
                endDate: { $type: 'date' }
              }
            },
            {
              $group: {
                _id: null,
                expiringInNext5Days: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$status', 'Active'] },
                          { $gte: ['$endDate', ptWindow.start] },
                          { $lt: ['$endDate', ptWindow.endExclusive] }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                expiringToday: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$status', 'Active'] },
                          { $gte: ['$endDate', todayUtc] },
                          { $lt: ['$endDate', tomorrowUtc] }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                alreadyExpired: {
                  $sum: {
                    $cond: [
                      {
                        $or: [
                          { $ne: ['$status', 'Active'] },
                          { $lt: ['$endDate', todayUtc] }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                }
              }
            }
          ])
        ]);
        const data = planResult[0]?.data || [];
        const total = planResult[0]?.metadata[0]?.total || 0;
        const plans = data.map(plan => {
          const paidMinor = plan.paidMinor || 0;
          const totalFeeMinor = plan.totalFeeMinor || 0;
          return {
            packageId: plan._id,
            member: {
              _id: plan.member._id,
              fullName: plan.member.fullName,
              phone: plan.member.phone,
              memberId: plan.member.legacyMemberId
            },
            packageName: plan.packageName,
            expiryDate: plan.endDate,
            remainingDays: getRemainingDays(plan.endDate, now, timeZone),
            agreedFee: fromMinorUnits(totalFeeMinor),
            paidAmount: fromMinorUnits(paidMinor),
            pendingAmount: fromMinorUnits(Math.max(0, totalFeeMinor - paidMinor)),
            paymentStatus: paidMinor <= 0 ? 'Unpaid' : paidMinor >= totalFeeMinor ? 'Paid' : 'Partially Paid',
            status: plan.status
          };
        });
        const counts = summaryResult[0] || {};
        return res.json({
          success: true,
          timeZone,
          expiringPlans: plans,
          summary: {
            expiringInNext5Days: counts.expiringInNext5Days || 0,
            expiringToday: counts.expiringToday || 0,
            alreadyExpired: counts.alreadyExpired || 0
          },
          pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) }
        });
      }

      const packages = await TrainerPTPackage.find(packageFilter)
        .select('memberId packageName endDate totalFeeMinor status')
        .populate('memberId', 'fullName phone legacyMemberId')
        .sort({ endDate: 1 })
        .limit(5)
        .lean();
      const byMember = new Map();
      for (const pkg of packages) {
        if (!pkg.memberId) continue;
        const key = String(pkg.memberId._id);
        if (search) {
          const haystack = [pkg.memberId.fullName, pkg.memberId.phone, pkg.memberId.memberId, pkg.packageName]
            .map(value => String(value || '').toLowerCase())
            .join(' ');
          if (!haystack.includes(search.toLowerCase())) continue;
        }
        if (!byMember.has(key)) {
          byMember.set(key, {
            member: pkg.memberId,
            packageName: pkg.packageName,
            expiryDate: pkg.endDate,
            remainingDays: getRemainingDays(pkg.endDate, now, timeZone),
            agreedFee: fromMinorUnits(pkg.totalFeeMinor || 0),
            paymentStatus: 'Pending',
            status: pkg.status
          });
        }
      }
      const expiringPlans = Array.from(byMember.values()).sort((a, b) => new Date(a.expiryDate) - new Date(b.expiryDate));
      const packageIds = packages.map(pkg => pkg._id);
      const paymentRows = packageIds.length ? await TrainerPTPayment.aggregate([
        {
          $match: {
            tenantId: req.tenantId,
            businessId: req.owner.businessId,
            packageId: { $in: packageIds },
            status: { $in: ['Success', 'Refunded'] }
          }
        },
        {
          $addFields: {
            netAmountMinor: {
              $max: [
                0,
                { $subtract: ['$amountMinor', { $sum: { $ifNull: ['$refunds.amountMinor', []] } }] }
              ]
            }
          }
        },
        { $group: {
          _id: '$packageId',
          totalFeePaidMinor: { $sum: '$netAmountMinor' }
        } }
      ]) : [];
      const paymentMap = new Map(paymentRows.map(row => [String(row._id), row]));
      for (const plan of expiringPlans) {
        const pkg = packages.find(item => item.memberId && String(item.memberId._id) === String(plan.member._id));
        if (!pkg) continue;
        const payment = paymentMap.get(String(pkg._id));
        const paid = payment?.totalFeePaidMinor || 0;
        const fee = pkg.totalFeeMinor || 0;
        plan.paymentStatus = paid <= 0 ? 'Unpaid' : paid >= fee ? 'Paid' : 'Partially Paid';
      }

      if (!isViewAll) {
          const allRelevant = await TrainerPTPackage.find({
            tenantId: req.tenantId,
            businessId: req.owner.businessId,
            status: { $ne: 'Cancelled' },
            endDate: { $type: 'date' }
          }).select('_id status endDate').lean();
          const summary = {
            expiringInNext5Days: allRelevant.filter(pkg => pkg.status === 'Active' && pkg.endDate >= ptWindow.start && pkg.endDate < ptWindow.endExclusive).length,
            expiringToday: allRelevant.filter(pkg => pkg.status === 'Active' && pkg.endDate >= todayUtc && pkg.endDate < tomorrowUtc).length,
            alreadyExpired: allRelevant.filter(pkg => pkg.status !== 'Active' || pkg.endDate < todayUtc).length
          };
          return res.json({
            success: true,
            timeZone,
            expiringPlans: expiringPlans.slice(0, 5),
            summary
          });
      }
      const total = expiringPlans.length;
      const start = (page - 1) * limit;
      const pagedPlans = expiringPlans.slice(start, start + limit);
      const allRelevant = await TrainerPTPackage.find({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        status: { $ne: 'Cancelled' },
        endDate: { $type: 'date' }
      }).select('_id status endDate').lean();
      const summary = {
        expiringInNext5Days: allRelevant.filter(pkg => pkg.status === 'Active' && pkg.endDate >= ptWindow.start && pkg.endDate < ptWindow.endExclusive).length,
        expiringToday: allRelevant.filter(pkg => pkg.status === 'Active' && pkg.endDate >= todayUtc && pkg.endDate < tomorrowUtc).length,
        alreadyExpired: allRelevant.filter(pkg => pkg.status !== 'Active' || pkg.endDate < todayUtc).length
      };
      return res.json({
        success: true,
        timeZone,
        expiringPlans: pagedPlans,
        summary,
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) }
      });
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
  let scheduleIdForCleanup = null;
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
    const {
      memberId, title, date, startTime, endTime, notes = '',
      repeat = 'none', endDate = '', weekdays = []
    } = req.body || {};
    if (!validId(memberId)) return res.status(400).json({ success: false, message: 'Select a valid client' });
    const sessionTitle = String(title || '').trim();
    const sessionNotes = String(notes || '').trim();
    if (!sessionTitle || sessionTitle.length > 120) {
      return res.status(400).json({ success: false, message: 'Session title is required and must be 120 characters or fewer' });
    }
    if (sessionNotes.length > 2000) {
      return res.status(400).json({ success: false, message: 'Notes must be 2,000 characters or fewer' });
    }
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
      ? [...new Set(weekdays.map(Number).filter(day => Number.isInteger(day) && day >= 0 && day <= 6))]
      : [];
    const dates = repeat === 'none'
      ? [date]
      : getScheduleDates(date, endDate, repeat, normalizedWeekdays);
    if (!dates.length) return res.status(400).json({ success: false, message: 'No valid recurring dates were found' });

    const occurrences = dates.map(occurrenceDate => {
      const occurrenceStart = parseLocalDateTime(occurrenceDate, startTime, timeZone);
      const occurrenceEnd = parseLocalDateTime(occurrenceDate, endTime, timeZone);
      if (!occurrenceStart || !occurrenceEnd || occurrenceEnd <= occurrenceStart) {
        return null;
      }
      return {
        occurrenceDate,
        startAt: occurrenceStart,
        endAt: occurrenceEnd
      };
    });
    if (occurrences.some(occurrence => !occurrence)) {
      return res.status(400).json({ success: false, message: 'One or more recurring dates are invalid' });
    }

    const validOccurrences = occurrences;
    const conflicts = await TrainerSession.find({
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      ownerId: req.owner._id,
      status: { $ne: 'Cancelled' },
      startAt: { $lt: validOccurrences[validOccurrences.length - 1].endAt },
      endAt: { $gt: validOccurrences[0].startAt }
    }).select('startAt endAt').lean();
    const conflict = validOccurrences.find(occurrence => conflicts.some(existing =>
      existing.startAt < occurrence.endAt && existing.endAt > occurrence.startAt
    ));
    if (conflict) {
      return res.status(409).json({
        success: false,
        code: 'SESSION_OVERLAP',
        message: `This time overlaps another session on ${conflict.occurrenceDate}`
      });
    }

    let schedule = null;
    if (repeat !== 'none') {
      schedule = await TrainerSessionSchedule.create({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        ownerId: req.owner._id,
        memberId: member._id,
        title: sessionTitle,
        startDate: date,
        endDate: endDate || '',
        startTime,
        endTime,
        repeat,
        weekdays: normalizedWeekdays,
        timezone: timeZone,
        notes: sessionNotes,
        status: 'Active'
      });
      scheduleIdForCleanup = schedule._id;
    }

    const createdSessions = await TrainerSession.insertMany(validOccurrences.map(occurrence => ({
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      ownerId: req.owner._id,
      memberId: member._id,
      scheduleId: schedule ? schedule._id : null,
      title: sessionTitle,
      startAt: occurrence.startAt,
      endAt: occurrence.endAt,
      notes: sessionNotes,
      status: 'Scheduled'
    })));
    scheduleIdForCleanup = null;
    return res.status(201).json({
      success: true,
      scheduleId: schedule ? schedule._id : null,
      sessionsCreated: createdSessions.length,
      session: createdSessions[0] || null
    });
  } catch (error) {
    console.error('Create trainer session error:', error);
    if (scheduleIdForCleanup) {
      try {
        await TrainerSession.deleteMany({
          tenantId: req.tenantId,
          businessId: req.owner.businessId,
          ownerId: req.owner._id,
          scheduleId: scheduleIdForCleanup
        });
        await TrainerSessionSchedule.deleteOne({
          _id: scheduleIdForCleanup,
          tenantId: req.tenantId,
          businessId: req.owner.businessId,
          ownerId: req.owner._id
        });
      } catch (cleanupError) {
        console.error('Clean up failed trainer session creation:', cleanupError);
      }
    }
    if (error?.name === 'ValidationError') {
      const validationMessage = Object.values(error.errors || {})
        .map(item => item.message)
        .filter(Boolean)
        .join('; ');
      return res.status(400).json({
        success: false,
        message: validationMessage || 'Session details are invalid'
      });
    }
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

    const previousPackage = await TrainerPTPackage.findOne({
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      memberId: member._id,
      status: { $ne: 'Cancelled' }
    }).sort({ startDate: -1, createdAt: -1 }).lean();

    const {
      packageName, packageType, startDate, endDate, agreedFee,
      paymentOption = 'Pay Later', amountReceived = 0,
      paymentMethod = 'Cash', transactionReference = '', notes = '', requestId = ''
    } = req.body || {};
    const start = parseDateParts(startDate);
    const end = parseDateParts(endDate);
    if (!start || !end) return res.status(400).json({ success: false, message: 'Enter valid renewal dates' });
    if (endDate < startDate) return res.status(400).json({ success: false, message: 'Expiry date must be on or after the start date' });
    const resolvedPackageName = String(packageName || previousPackage?.packageName || '').trim();
    if (!resolvedPackageName) return res.status(400).json({ success: false, message: 'New training plan is required' });
    const allowedTypes = ['Monthly', 'Quarterly', 'Half-Yearly', 'Yearly', 'One-Time Package', 'Custom Duration'];
    const resolvedPackageType = packageType || previousPackage?.packageType;
    if (!allowedTypes.includes(resolvedPackageType)) return res.status(400).json({ success: false, message: 'Select a valid training plan duration' });
    const resolvedAgreedFee = agreedFee === undefined || agreedFee === null || agreedFee === ''
      ? (previousPackage ? fromMinorUnits(previousPackage.totalFeeMinor) : null)
      : agreedFee;
    const feeMinor = toMinorUnits(resolvedAgreedFee);
    if (feeMinor === null || feeMinor <= 0) return res.status(400).json({ success: false, message: 'Enter a positive agreed fee' });
    if (!['Full Payment', 'Partial Payment', 'Pay Later'].includes(paymentOption)) {
      return res.status(400).json({ success: false, message: 'Select a valid payment option' });
    }

    if (String(requestId).trim()) {
      const duplicate = await TrainerPTPackage.findOne({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        memberId: member._id,
        $or: [
          { requestId: String(requestId).trim() },
          { startDate: new Date(`${startDate}T00:00:00.000Z`) }
        ]
      }).lean();
      if (duplicate) return res.status(409).json({ success: false, code: 'DUPLICATE_RENEWAL', message: 'This renewal has already been recorded' });
    }
    const pkg = await TrainerPTPackage.create({
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      memberId: member._id,
      trainerId: member.assignedTrainerId || null,
      packageName: resolvedPackageName,
      packageType: resolvedPackageType,
      startDate: new Date(`${startDate}T00:00:00.000Z`),
      endDate: new Date(`${endDate}T00:00:00.000Z`),
      totalFeeMinor: feeMinor,
      collectedAmountMinor: 0,
      paymentFrequency: 'One-Time',
      requestId: String(requestId).trim(),
      status: endDate >= new Date().toISOString().slice(0, 10) ? 'Active' : 'Expired',
      createdBy: req.owner._id
    });
    let receivedMinor = 0;
    if (paymentOption === 'Full Payment') receivedMinor = feeMinor;
    if (paymentOption === 'Partial Payment') receivedMinor = toMinorUnits(amountReceived);
    if (receivedMinor !== null && receivedMinor > 0) {
      if (receivedMinor > feeMinor) return res.status(400).json({ success: false, message: 'Amount received cannot exceed the agreed fee' });
      const paymentDate = new Date();
      const receiptNumber = makePTReceiptNumber();
      const paymentId = new mongoose.Types.ObjectId();
      const businessDetails = await Business.findById(req.tenantId)
        .select('businessName phone email address logoUrl')
        .lean();
      const payment = new TrainerPTPayment({
        _id: paymentId,
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        packageId: pkg._id,
        memberId: member._id,
        trainerId: member.assignedTrainerId || null,
        amountMinor: receivedMinor,
        paymentMethod: ['Cash', 'UPI', 'Card', 'Bank Transfer', 'Other'].includes(paymentMethod) ? paymentMethod : 'Cash',
        transactionReference: String(transactionReference).trim().slice(0, 120),
        receiptNumber,
        requestId: String(requestId).trim().slice(0, 120),
        paymentDate,
        status: 'Success',
        notes: String(notes).trim().slice(0, 1000),
        createdBy: req.owner._id
      });
      payment.receiptSnapshot = createPTReceiptSnapshot({
        receiptNumber,
        paymentTransactionId: paymentId,
        receiptDate: paymentDate,
        business: {
          businessName: businessDetails?.businessName || business.businessName || 'Personal Trainer',
          phone: businessDetails?.phone || '',
          email: businessDetails?.email || '',
          address: businessDetails?.address || '',
          logoUrl: businessDetails?.logoUrl || ''
        },
        trainerName: req.owner.name || 'Personal Trainer',
        member: {
          id: String(member._id),
          memberId: member.legacyMemberId || member.memberId || String(member._id),
          fullName: member.fullName || '',
          phone: member.phone || ''
        },
        plan: {
          id: String(pkg._id),
          name: pkg.packageName,
          agreedFeeMinor: feeMinor
        },
        previousPaidMinor: 0,
        currentPaymentMinor: receivedMinor,
        paymentMethod: payment.paymentMethod,
        transactionReference: payment.transactionReference,
        paymentDate,
        notes: payment.notes
      });
      await payment.save();
    }
    pkg.collectedAmountMinor = receivedMinor;
    await pkg.save();
    return res.status(201).json({
      success: true,
      package: pkg,
      renewal: {
        previousAgreedFee: previousPackage ? fromMinorUnits(previousPackage.totalFeeMinor) : null,
        newAgreedFee: fromMinorUnits(feeMinor),
        paidAmount: fromMinorUnits(receivedMinor),
        remainingBalance: fromMinorUnits(Math.max(0, feeMinor - receivedMinor)),
        paymentStatus: receivedMinor >= feeMinor ? 'FULLY PAID' : receivedMinor > 0 ? 'PARTIALLY PAID' : 'UNPAID'
      },
      collectedAmount: fromMinorUnits(receivedMinor),
      remainingAmount: fromMinorUnits(feeMinor - receivedMinor)
    });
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
      memberId: payment.memberId?.legacyMemberId || payment.memberId?.memberId || '',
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

const createReceiptSnapshotFromPayment = ({
  payment,
  business,
  trainerName,
  previousPaidMinor,
  receiptNumber = payment.receiptNumber || makePTReceiptNumber()
}) => {
  const member = payment.memberId && typeof payment.memberId === 'object'
    ? payment.memberId
    : null;
  const ptPackage = payment.packageId && typeof payment.packageId === 'object'
    ? payment.packageId
    : null;
  if (!member || !ptPackage) return null;
  return createPTReceiptSnapshot({
    receiptNumber,
    paymentTransactionId: payment._id,
    receiptDate: payment.createdAt || payment.paymentDate,
    business: {
      businessName: business?.businessName || 'Personal Trainer',
      phone: business?.phone || '',
      email: business?.email || '',
      address: business?.address || '',
      logoUrl: business?.logoUrl || ''
    },
    trainerName: trainerName || 'Personal Trainer',
    member: {
      id: String(member._id),
      memberId: member.legacyMemberId || member.memberId || String(member._id),
      fullName: member.fullName || '',
      phone: member.phone || ''
    },
    plan: {
      id: String(ptPackage._id),
      name: ptPackage.packageName || 'Personal Training',
      agreedFeeMinor: ptPackage.totalFeeMinor || 0
    },
    previousPaidMinor,
    currentPaymentMinor: payment.amountMinor,
    paymentMethod: payment.paymentMethod,
    transactionReference: payment.transactionReference || '',
    paymentDate: payment.paymentDate,
    notes: payment.notes || ''
  });
};

exports.getPTPaymentOverview = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
    const requestedPeriod = String(req.query.period || 'month');
    const period = requestedPeriod === 'all' ? null : resolveReportPeriod({
      period: requestedPeriod,
      from: req.query.from,
      to: req.query.to,
      timezone: timeZone
    });
    if (requestedPeriod !== 'all' && !period) {
      return res.status(400).json({ success: false, message: 'Invalid payment date range' });
    }

    const scoped = { tenantId: req.tenantId, businessId: req.owner.businessId };
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 25));
    const historyFilter = { ...scoped };
    if (period) historyFilter.paymentDate = { $gte: period.from, $lt: period.toExclusive };
    const paymentFilter = { ...historyFilter };

    const search = String(req.query.search || '').trim().slice(0, 100);
    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const matchingMembers = await Member.find({
        ...scoped,
        $or: [
          { fullName: { $regex: escaped, $options: 'i' } },
          { phone: { $regex: escaped, $options: 'i' } },
          { legacyMemberId: { $regex: escaped, $options: 'i' } }
        ]
      }).select('_id').lean();
      const searchConditions = [
        { memberId: { $in: matchingMembers.map(member => member._id) } },
        { receiptNumber: { $regex: escaped, $options: 'i' } },
        { transactionReference: { $regex: escaped, $options: 'i' } }
      ];
      if (validId(search)) searchConditions.push({ _id: search });
      paymentFilter.$or = searchConditions;
    }

    const [payments, filteredTransactions, totalTransactions, pendingCount, paymentTotals, packages] = await Promise.all([
      TrainerPTPayment.find(paymentFilter)
        .populate('memberId', 'fullName phone legacyMemberId')
        .populate('packageId', 'packageName totalFeeMinor')
        .sort({ paymentDate: -1, createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      TrainerPTPayment.countDocuments(paymentFilter),
      TrainerPTPayment.countDocuments(historyFilter),
      TrainerPTPayment.countDocuments({ ...historyFilter, status: 'Pending' }),
      TrainerPTPayment.aggregate([
        { $match: { ...scoped, status: { $in: ['Success', 'Refunded'] }, ...(period ? { paymentDate: paymentFilter.paymentDate } : {}) } },
        {
          $addFields: {
            netAmountMinor: {
              $max: [
                0,
                { $subtract: ['$amountMinor', { $sum: { $ifNull: ['$refunds.amountMinor', []] } }] }
              ]
            }
          }
        },
        {
          $group: {
            _id: null,
            collectionMinor: {
              $sum: {
                $cond: [{ $eq: ['$status', 'Success'] }, '$netAmountMinor', 0]
              }
            }
          }
        }
      ]),
      TrainerPTPackage.find({ ...scoped, status: { $ne: 'Cancelled' } })
        .select('_id memberId packageName totalFeeMinor status')
        .lean()
    ]);

    const packageIds = packages.map(pkg => pkg._id);
    const packagePaid = packageIds.length
      ? await TrainerPTPayment.aggregate([
          {
            $match: {
              ...scoped,
              packageId: { $in: packageIds },
              status: { $in: ['Success', 'Refunded'] }
            }
          },
          {
            $addFields: {
              netAmountMinor: {
                $max: [
                  0,
                  { $subtract: ['$amountMinor', { $sum: { $ifNull: ['$refunds.amountMinor', []] } }] }
                ]
              }
            }
          },
          { $group: { _id: '$packageId', collectedMinor: { $sum: '$netAmountMinor' } } }
        ])
      : [];
    const collectedMap = new Map(packagePaid.map(row => [String(row._id), row.collectedMinor]));
    const [dueOutstanding] = await TrainerMonthlyDue.aggregate([
      { $match: {
        ...scoped,
        status: { $ne: 'PAID' },
        remainingMinor: { $gt: 0 }
      } },
      { $group: { _id: null, outstandingMinor: { $sum: '$remainingMinor' } } }
    ]);
    let outstandingMinor = dueOutstanding?.outstandingMinor || 0;

    const legacyPayments = payments.filter(payment =>
      ['Success', 'Refunded'].includes(payment.status) && !payment.receiptSnapshot
    );
    if (legacyPayments.length) {
      const legacyIds = legacyPayments.map(payment => payment._id);
      const legacyPackageIds = [...new Map(
        legacyPayments
          .filter(payment => payment.packageId?._id)
          .map(payment => [String(payment.packageId._id), payment.packageId._id])
      ).values()];
      const receiptSequence = legacyPackageIds.length
        ? await TrainerPTPayment.aggregate([
            {
              $match: {
                ...scoped,
                packageId: { $in: legacyPackageIds },
                status: { $in: ['Success', 'Refunded'] }
              }
            },
            {
              $setWindowFields: {
                partitionBy: '$packageId',
                sortBy: { createdAt: 1, _id: 1 },
                output: {
                  cumulativePaidMinor: {
                    $sum: '$amountMinor',
                    window: { documents: ['unbounded', 'current'] }
                  }
                }
              }
            },
            { $match: { _id: { $in: legacyIds } } },
            { $project: { _id: 1, cumulativePaidMinor: 1 } }
          ])
        : [];
      const sequenceById = new Map(receiptSequence.map(row => [
        String(row._id),
        row.cumulativePaidMinor
      ]));
      const businessDetails = await Business.findById(req.tenantId)
        .select('businessName phone email address logoUrl')
        .lean();
      const operations = [];
      const snapshotsById = new Map();
      for (const payment of legacyPayments) {
        const cumulativePaidMinor = sequenceById.get(String(payment._id));
        if (cumulativePaidMinor === undefined) continue;
        const receiptNumber = payment.receiptNumber || makePTReceiptNumber();
        const snapshot = createReceiptSnapshotFromPayment({
          payment,
          business: businessDetails,
          trainerName: req.owner.name,
          previousPaidMinor: cumulativePaidMinor - payment.amountMinor,
          receiptNumber
        });
        if (!snapshot) continue;
        snapshotsById.set(String(payment._id), snapshot);
        operations.push({
          updateOne: {
            filter: {
              ...scoped,
              _id: payment._id,
              $or: [
                { receiptSnapshot: { $exists: false } },
                { receiptSnapshot: null }
              ]
            },
            update: { $set: { receiptNumber, receiptSnapshot: snapshot } }
          }
        });
      }
      if (operations.length) {
        await TrainerPTPayment.bulkWrite(operations, { ordered: true });
        const stored = await TrainerPTPayment.find({ _id: { $in: legacyIds }, ...scoped })
          .select('_id receiptNumber receiptSnapshot')
          .lean();
        const storedById = new Map(stored.map(payment => [String(payment._id), payment]));
        for (const payment of legacyPayments) {
          const canonical = storedById.get(String(payment._id));
          if (canonical?.receiptSnapshot) {
            payment.receiptNumber = canonical.receiptNumber;
            payment.receiptSnapshot = canonical.receiptSnapshot;
          } else {
            payment.receiptSnapshot = snapshotsById.get(String(payment._id));
          }
        }
      }
    }

    const totalPages = Math.ceil(filteredTransactions / limit);
    return res.json({
      success: true,
      period: period
        ? { from: period.from, to: period.to, period: period.period }
        : { from: null, to: null, period: 'all' },
      summary: {
        personalTrainingCollection: fromMinorUnits(paymentTotals[0]?.collectionMinor || 0),
        totalTransactions,
        pendingTransactions: pendingCount,
        outstandingFees: fromMinorUnits(outstandingMinor)
      },
      pagination: { page, limit, total: filteredTransactions, totalPages },
      payments: payments.map(payment => {
        const snapshot = payment.receiptSnapshot;
        return {
          ...payment,
          amount: fromMinorUnits(payment.amountMinor),
          refundedAmount: fromMinorUnits((payment.refunds || []).reduce((sum, refund) => sum + (refund.amountMinor || 0), 0)),
          memberName: payment.memberId?.fullName || 'Member unavailable',
          memberPhone: payment.memberId?.phone || '',
          planName: payment.packageId?.packageName || 'Personal Training',
          agreedFee: snapshot ? fromMinorUnits(snapshot.plan.agreedFeeMinor) : null,
          previousPaidAmount: snapshot ? fromMinorUnits(snapshot.payment.previousPaidMinor) : null,
          totalPaid: snapshot ? fromMinorUnits(snapshot.payment.totalPaidMinor) : null,
          remainingBalance: snapshot ? fromMinorUnits(snapshot.payment.remainingBalanceMinor) : null,
          paymentStatus: snapshot?.payment?.paymentStatus || ''
        };
      })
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
    if (!validId(req.params.paymentId)) {
      return res.status(400).json({ success: false, message: 'Invalid payment ID' });
    }
    const scoped = { tenantId: req.tenantId, businessId: req.owner.businessId };
    const payment = await TrainerPTPayment.findOne({
      _id: req.params.paymentId,
      ...scoped,
      status: { $in: ['Success', 'Refunded'] }
    }).populate('memberId', 'fullName phone legacyMemberId')
      .populate('packageId', 'packageName totalFeeMinor')
      .lean();
    if (!payment) {
      return res.status(404).json({ success: false, message: 'Personal Training receipt not found' });
    }

    let snapshot = payment.receiptSnapshot;
    if (!snapshot) {
      const packageId = payment.packageId?._id;
      if (!packageId || !payment.memberId) {
        return res.status(409).json({ success: false, message: 'Receipt details are unavailable for this legacy payment' });
      }
      const sortDate = payment.createdAt || payment.paymentDate;
      const previousPayments = await TrainerPTPayment.find({
        ...scoped,
        packageId,
        status: { $in: ['Success', 'Refunded'] },
        $or: [
          { createdAt: { $lt: sortDate } },
          { createdAt: sortDate, _id: { $lt: payment._id } }
        ]
      }).select('amountMinor').lean();
      const previousPaidMinor = previousPayments.reduce(
        (total, previous) => total + previous.amountMinor,
        0
      );
      const businessDetails = await Business.findById(req.tenantId)
        .select('businessName phone email address logoUrl')
        .lean();
      snapshot = createReceiptSnapshotFromPayment({
        payment,
        business: businessDetails,
        trainerName: req.owner.name,
        previousPaidMinor
      });
      if (!snapshot) {
        return res.status(409).json({ success: false, message: 'Receipt details are unavailable for this legacy payment' });
      }
      const stored = await TrainerPTPayment.findOneAndUpdate({
        ...scoped,
        _id: payment._id,
        $or: [
          { receiptSnapshot: { $exists: false } },
          { receiptSnapshot: null }
        ]
      }, {
        $set: {
          receiptNumber: snapshot.receiptNumber,
          receiptSnapshot: snapshot
        }
      }, { new: true }).select('receiptNumber receiptSnapshot').lean();
      if (stored?.receiptSnapshot) {
        snapshot = stored.receiptSnapshot;
      } else {
        const existing = await TrainerPTPayment.findOne({ ...scoped, _id: payment._id })
          .select('receiptSnapshot')
          .lean();
        if (!existing?.receiptSnapshot) {
          return res.status(409).json({ success: false, message: 'Receipt snapshot could not be saved' });
        }
        snapshot = existing.receiptSnapshot;
      }
    }
    return res.json({ success: true, receipt: serializePTReceiptSnapshot(snapshot) });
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
    const dueRows = await TrainerMonthlyDue.find({
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      status: { $ne: 'PAID' },
      remainingMinor: { $gt: 0 }
    }).populate('memberId', 'fullName phone legacyMemberId')
      .populate('packageId', 'packageName')
      .sort({ billingYear: 1, billingMonth: 1 })
      .lean();
    const memberMap = new Map();
    for (const due of dueRows) {
      if (!due.memberId) continue;
      const memberId = String(due.memberId._id);
      const searchable = `${due.memberId.fullName} ${due.memberId.phone} ${due.memberId.legacyMemberId || memberId}`.toLowerCase();
      if (search && !searchable.includes(search.toLowerCase())) continue;
      if (!memberMap.has(memberId)) {
        memberMap.set(memberId, {
          _id: memberId,
          fullName: due.memberId.fullName,
          phone: due.memberId.phone,
          totalFee: 0,
          alreadyPaid: 0,
          pendingAmount: 0,
          ptPackages: []
        });
      }
      const member = memberMap.get(memberId);
      member.totalFee += (due.agreedFeeMinor || 0) / 100;
      member.alreadyPaid += (due.confirmedPaidMinor || 0) / 100;
      member.pendingAmount += (due.remainingMinor || 0) / 100;
      member.ptPackages.push({
        _id: due._id,
        dueId: due._id,
        packageId: due.packageId?._id || due.packageId,
        packageName: due.packageId?.packageName || 'Personal Training',
        billingMonth: due.billingMonth,
        billingYear: due.billingYear,
        totalFee: (due.agreedFeeMinor || 0) / 100,
        alreadyPaid: (due.confirmedPaidMinor || 0) / 100,
        pendingAmount: (due.remainingMinor || 0) / 100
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
      ? `${config.frontendUrl.replace(/\/$/, '')}/public/feedback/${encodeURIComponent(publicToken)}`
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
      feedbackUrl: `${config.frontendUrl.replace(/\/$/, '')}/public/feedback/${encodeURIComponent(token)}`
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

const getPersonalTrainerPendingDueSummary = async (tenantId, businessId, now) => {
  const [totals] = await TrainerMonthlyDue.aggregate([
    {
      $match: {
        tenantId,
        businessId,
        status: { $ne: 'PAID' },
        remainingMinor: { $gt: 0 }
      }
    },
    {
      $group: {
        _id: '$memberId',
        totalOutstandingMinor: { $sum: '$remainingMinor' },
        unpaidCount: { $sum: { $cond: [{ $eq: ['$status', 'UNPAID'] }, 1, 0] } },
        partialCount: { $sum: { $cond: [{ $eq: ['$status', 'PARTIALLY PAID'] }, 1, 0] } },
        overdueCount: {
          $sum: {
            $cond: [
              { $and: [{ $lt: ['$dueDate', now] }, { $ne: ['$status', 'PAID'] }] },
              1,
              0
            ]
          }
        }
      }
    },
    {
      $group: {
        _id: null,
        totalOutstandingMinor: { $sum: '$totalOutstandingMinor' },
        unpaidCount: { $sum: '$unpaidCount' },
        partialCount: { $sum: '$partialCount' },
        overdueCount: { $sum: '$overdueCount' },
        memberCount: { $sum: 1 }
      }
    }
  ]).allowDiskUse(true);
  return {
    totalOutstandingMinor: totals?.totalOutstandingMinor || 0,
    totalOutstanding: fromMinorUnits(totals?.totalOutstandingMinor || 0),
    unpaidCount: totals?.unpaidCount || 0,
    partialCount: totals?.partialCount || 0,
    overdueCount: totals?.overdueCount || 0,
    memberCount: totals?.memberCount || 0
  };
};

exports.getPersonalTrainerPendingDueSummary = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const summary = await getPersonalTrainerPendingDueSummary(
      req.tenantId,
      req.owner.businessId,
      new Date()
    );
    return res.json({ success: true, summary });
  } catch (error) {
    console.error('Personal trainer pending due summary error:', error);
    return res.status(500).json({ success: false, message: 'Unable to load pending payment summary' });
  }
};

exports.generatePersonalTrainerMonthlyDues = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
    const created = await synchronizePersonalTrainerMonthlyDues(req, timeZone, true);
    return res.json({ success: true, created, message: 'Monthly dues generated safely and idempotently' });
  } catch (error) {
    console.error('Generate PT monthly dues error:', error);
    return res.status(500).json({ success: false, message: 'Unable to generate monthly dues' });
  }
};

exports.listPersonalTrainerPendingDues = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const now = new Date();
    const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit, 10) || 25));
    const filter = {
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      status: { $ne: 'PAID' },
      remainingMinor: { $gt: 0 }
    };
    if (req.query.month) filter.billingMonth = Number(req.query.month);
    if (req.query.year) filter.billingYear = Number(req.query.year);
    const statusFilter = String(req.query.status || '').trim().toUpperCase();
    if (statusFilter === 'OVERDUE') {
      filter.dueDate = { $lt: now };
      filter.status = { $in: ['UNPAID', 'PARTIALLY PAID'] };
    } else if (statusFilter) {
      filter.status = statusFilter;
    }
    if (String(req.query.overdue).toLowerCase() === 'true') {
      filter.dueDate = { $lt: now };
      filter.status = { $in: ['UNPAID', 'PARTIALLY PAID'] };
    }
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
    const includeSummary = String(req.query.includeSummary).toLowerCase() !== 'false';
    const summaryRequest = includeSummary
      ? getPersonalTrainerPendingDueSummary(req.tenantId, req.owner.businessId, now)
      : Promise.resolve(null);
    const [rows, total, summary] = await Promise.all([
      TrainerMonthlyDue.find(filter)
        .select('_id memberId billingMonth billingYear dueDate agreedFeeMinor confirmedPaidMinor remainingMinor status')
        .populate('memberId', 'fullName phone legacyMemberId')
        .sort({ dueDate: 1, billingYear: 1, billingMonth: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      TrainerMonthlyDue.countDocuments(filter),
      summaryRequest
    ]);
    const duesWithDisplayStatus = rows.map(due => ({
      ...due,
      status: due.status === 'PAID'
        ? 'PAID'
        : due.dueDate && new Date(due.dueDate) < now
          ? 'OVERDUE'
          : due.status
    }));
    const response = {
      success: true,
      dues: duesWithDisplayStatus,
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) }
    };
    if (summary) response.summary = summary;
    return res.json(response);
  } catch (error) {
    console.error('List PT pending dues error:', error);
    return res.status(500).json({ success: false, message: 'Unable to load pending payments' });
  }
};

exports.collectPersonalTrainerDuePayment = async (req, res) => {
  const session = await mongoose.startSession();
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const allocations = Array.isArray(req.body?.allocations) ? req.body.allocations : [];
    if (!allocations.length) return res.status(400).json({ success: false, message: 'Select at least one billing month' });
    const memberId = String(req.body?.memberId || '');
    if (!validId(memberId)) return res.status(400).json({ success: false, message: 'Select a valid client' });
    const member = await Member.findOne({
      _id: memberId,
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      deletedAt: null
    }).select('_id').lean();
    if (!member) return res.status(404).json({ success: false, message: 'Client not found in this account' });
    const paymentMethod = String(req.body?.paymentMethod || '');
    const paymentDate = req.body?.paymentDate ? new Date(req.body.paymentDate) : new Date();
    if (!['Cash', 'UPI', 'Card', 'Bank Transfer', 'Other'].includes(paymentMethod) || Number.isNaN(paymentDate.getTime())) {
      return res.status(400).json({ success: false, message: 'Enter a valid payment method and date' });
    }
    const requestId = String(req.body?.requestId || '').trim();
    if (!requestId) return res.status(400).json({ success: false, message: 'A unique confirmation reference is required' });

    await session.withTransaction(async () => {
      const paymentAllocations = [];
      let totalMinor = 0;
      let firstPackageId = null;
      const seenDueIds = new Set();
      for (const allocation of allocations) {
        if (!validId(allocation.dueId)) throw Object.assign(new Error('INVALID_DUE'), { statusCode: 400 });
        if (seenDueIds.has(String(allocation.dueId))) {
          throw Object.assign(new Error('DUPLICATE_ALLOCATION'), { statusCode: 400 });
        }
        seenDueIds.add(String(allocation.dueId));
        const amountMinor = toMinorUnits(Number(allocation.amount));
        if (!Number.isFinite(amountMinor) || amountMinor <= 0) throw Object.assign(new Error('INVALID_AMOUNT'), { statusCode: 400 });
        const due = await TrainerMonthlyDue.findOne({
          _id: allocation.dueId,
          tenantId: req.tenantId,
          businessId: req.owner.businessId,
          memberId: member._id,
          status: { $ne: 'PAID' },
          remainingMinor: { $gt: 0 }
        }).session(session);
        if (!due) throw Object.assign(new Error('DUE_NOT_FOUND'), { statusCode: 404 });
        if (amountMinor > due.remainingMinor) throw Object.assign(new Error('AMOUNT_EXCEEDS_DUE'), { statusCode: 400 });
        const previousPaidMinor = due.confirmedPaidMinor;
        const cumulativePaidMinor = previousPaidMinor + amountMinor;
        const remainingBalanceMinor = due.agreedFeeMinor - cumulativePaidMinor;
        due.confirmedPaidMinor = cumulativePaidMinor;
        due.remainingMinor = Math.max(0, remainingBalanceMinor);
        due.status = due.remainingMinor === 0 ? 'PAID' : 'PARTIALLY PAID';
        await due.save({ session });
        paymentAllocations.push({
          dueId: due._id,
          billingMonth: due.billingMonth,
          billingYear: due.billingYear,
          amountMinor,
          previousPaidMinor,
          cumulativePaidMinor,
          remainingBalanceMinor: due.remainingMinor
        });
        totalMinor += amountMinor;
        if (!firstPackageId) firstPackageId = due.packageId;
      }
      await TrainerPTPayment.create([{
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        packageId: firstPackageId,
        memberId: member._id,
        trainerId: req.owner._id,
        amountMinor: totalMinor,
        paymentMethod,
        transactionReference: String(req.body?.transactionReference || '').trim().slice(0, 120),
        paymentDate,
        status: 'Success',
        requestId,
        allocations: paymentAllocations,
        createdBy: req.owner._id
      }], { session });
    });
    return res.status(201).json({ success: true, message: 'Payment confirmed and allocated to the selected months' });
  } catch (error) {
    const status = error.statusCode || 500;
    if (status !== 500) return res.status(status).json({ success: false, message: error.message });
    console.error('Collect PT due payment error:', error);
    return res.status(500).json({ success: false, message: 'Unable to confirm the payment allocation' });
  } finally {
    await session.endSession();
  }
};
