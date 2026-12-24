const mongoose = require('mongoose');
const crypto = require('crypto');
const Business = require('../models/Business');
const Member = require('../models/Member');
const Enquiry = require('../models/Enquiry');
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
const TrainerFeedbackLink = require('../models/TrainerFeedbackLink');
const TrainerMonthlyDue = require('../models/TrainerMonthlyDue');
const BiometricCredential = require('../models/BiometricCredential');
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
const { getAttendanceDayBounds } = require('../utils/attendanceDates');
const { getPTPlanValidity } = require('../services/ptBiometricPlan');
const { createTrashRecord } = require('../services/trashService');
const faceRecognition = require('../services/faceRecognition');
const {
  FACE_MODEL_VERSION,
  BiometricIdentityError,
  enrollFaceTemplate,
  getActiveCredentials,
  revokeFaceTemplates,
  compareFaceDescriptor
} = require('../services/biometricIdentity');

const monthlyDueSyncs = new Map();

const validId = id => mongoose.Types.ObjectId.isValid(String(id));

const ensurePersonalTrainer = async (req, res) => {
  const business = await Business.findById(req.tenantId)
    .select('businessType timeZone businessName status')
    .lean();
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

const ensureNotesBusiness = async (req, res) => {
  const business = await Business.findById(req.tenantId).select('_id').lean();
  if (!business) {
    res.status(404).json({ success: false, message: 'Business not found' });
    return null;
  }
  return business;
};

const ensureFeedbackBusiness = async (req, res) => {
  const business = await Business.findById(req.tenantId).select('businessType businessName').lean();
  if (!business) {
    res.status(404).json({ success: false, message: 'Business not found' });
    return null;
  }
  return business;
};

const getOwnedPTMember = async (req, memberId, { allowMissingPackage = false } = {}) => {
  if (!validId(memberId)) return { error: 'INVALID_MEMBER', status: 400 };
  const member = await Member.findOne({
    _id: memberId,
    tenantId: req.tenantId,
    businessId: req.owner.businessId,
    deletedAt: null
  }).lean();
  if (!member) return { error: 'MEMBER_NOT_FOUND', status: 404 };
  const packageRow = await TrainerPTPackage.findOne({
    tenantId: req.tenantId,
    businessId: req.owner.businessId,
    memberId: member._id,
    status: { $ne: 'Cancelled' }
  }).sort({ startDate: -1, createdAt: -1 }).lean();
  if (!packageRow && !allowMissingPackage) return { error: 'PT_PLAN_NOT_FOUND', status: 404 };
  if (packageRow?.trainerId && String(packageRow.trainerId) !== String(req.owner._id)) {
    const assignedToTrainer = member.assignedTrainerId &&
      String(member.assignedTrainerId) === String(req.owner._id);
    if (!assignedToTrainer) return { error: 'MEMBER_NOT_OWNED', status: 403 };
  }
  return { member, packageRow };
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

const dateString = value => {
  const date = typeof value === 'string' ? parseDateParts(value) : value;
  return date ? `${String(date.year).padStart(4, '0')}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}` : '';
};

const utcDateParts = value => {
  const date = new Date(value);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate()
  };
};

const isDueDateOverdue = (value, now, timeZone) => {
  if (!value) return false;
  const dueDate = new Date(value);
  if (Number.isNaN(dueDate.getTime())) return false;
  const { year, month, day } = getLocalDateParts(now, timeZone);
  const today = localDateTimeToUtc({ year, month, day }, timeZone);
  return dueDate < today;
};

const nextDateString = (value, days = 1) => {
  const parts = parseDateParts(value);
  if (!parts) return '';
  return addUtcDays(new Date(Date.UTC(parts.year, parts.month - 1, parts.day)), days).toISOString().slice(0, 10);
};

const getDateRange = (from, to, timeZone) => {
  const start = parseLocalDateTime(from, '00:00', timeZone);
  const end = parseLocalDateTime(nextDateString(to), '00:00', timeZone);
  return start && end ? { start, end } : null;
};

const scheduleMatchesDate = (schedule, date) => {
  if (date < schedule.startDate || (schedule.endDate && date > schedule.endDate)) return false;
  const parsed = parseDateParts(date);
  if (!parsed) return false;
  const day = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day)).getUTCDay();
  const weekdays = Array.isArray(schedule.weekdays) ? schedule.weekdays : [];
  if (schedule.repeat === 'daily') return true;
  if (schedule.repeat === 'weekly') {
    const start = parseDateParts(schedule.startDate);
    const firstDay = start ? new Date(Date.UTC(start.year, start.month - 1, start.day)).getUTCDay() : day;
    return weekdays.length ? weekdays.includes(day) : day === firstDay;
  }
  return schedule.repeat === 'custom' && weekdays.includes(day);
};

const getTrainerSessionsForRange = async (req, business, from, to, options = {}) => {
  const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
  const range = getDateRange(from, to, timeZone);
  if (!range) return null;
  const scope = {
    tenantId: req.tenantId,
    businessId: req.owner.businessId,
    ownerId: req.owner._id
  };

  const search = String(options.search || '').trim().slice(0, 100);
  let memberIds = null;
  if (search) {
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    memberIds = await Member.find({
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      deletedAt: null,
      $or: [
        { fullName: { $regex: escaped, $options: 'i' } },
        { phone: { $regex: escaped, $options: 'i' } },
        { legacyMemberId: { $regex: escaped, $options: 'i' } }
      ]
    }).distinct('_id');
  }
  const scheduleFilter = {
    ...scope,
    status: 'Active',
    startDate: { $lte: to },
    $or: [{ endDate: '' }, { endDate: { $gte: from } }]
  };
  if (memberIds) scheduleFilter.memberId = { $in: memberIds };
  const schedules = await TrainerSessionSchedule.find(scheduleFilter)
    .populate('memberId', 'fullName phone memberId gender')
    .lean();
  const schedulesById = new Map(schedules.map(schedule => [String(schedule._id), schedule]));
  const sessionFilter = {
    ...scope,
    startAt: { $gte: range.start, $lt: range.end }
  };
  if (memberIds) sessionFilter.memberId = { $in: memberIds };
  if (options.includeStatuses && options.includeStatuses.length) {
    sessionFilter.status = { $in: options.includeStatuses };
  }
  const storedSessions = await TrainerSession.find(sessionFilter)
    .populate('memberId', 'fullName phone memberId gender')
    .sort({ startAt: 1 })
    .lean();

  const exceptionFilter = {
    ...scope,
    scheduleId: { $in: schedules.map(schedule => schedule._id) },
    occurrenceDate: { $gte: from, $lte: to }
  };
  if (memberIds) exceptionFilter.memberId = { $in: memberIds };
  const exceptions = schedules.length
    ? await TrainerSession.find(exceptionFilter)
      .populate('memberId', 'fullName phone memberId gender')
      .lean()
    : [];
  const results = new Map();
  const suppressed = new Set();
  const addStored = session => {
    const key = String(session._id);
    const schedule = session.scheduleId && schedulesById.get(String(session.scheduleId));
    results.set(key, serializeSession({
      ...session,
      repeat: schedule?.repeat,
      weekdays: schedule?.weekdays || [],
      endDate: schedule?.endDate || '',
      isRecurringOccurrence: Boolean(session.scheduleId)
    }));
    if (session.scheduleId) {
      const occurrence = session.occurrenceDate
        || dateString(getLocalDateParts(session.startAt, timeZone));
      if (occurrence) suppressed.add(`${session.scheduleId}:${occurrence}`);
    }
  };
  const exceptionKeys = new Set(exceptions
    .filter(session => session.occurrenceDate)
    .map(session => `${session.scheduleId}:${session.occurrenceDate}`));
  storedSessions.forEach(session => {
    if (session.scheduleId && !session.occurrenceDate) {
      const occurrence = dateString(getLocalDateParts(session.startAt, timeZone));
      if (exceptionKeys.has(`${session.scheduleId}:${occurrence}`)) return;
    }
    addStored(session);
  });
  exceptions.forEach(session => {
    if (session.scheduleId && session.occurrenceDate) {
      suppressed.add(`${session.scheduleId}:${session.occurrenceDate}`);
    }
    if (session.startAt >= range.start && session.startAt < range.end) addStored(session);
  });

  for (const schedule of schedules) {
    const scheduleTimeZone = isValidTimeZone(schedule.timezone) ? schedule.timezone : timeZone;
    for (let dayOffset = 0; ; dayOffset += 1) {
      const cursor = nextDateString(from, dayOffset);
      if (!cursor || cursor > to) break;
      if (!scheduleMatchesDate(schedule, cursor) || suppressed.has(`${schedule._id}:${cursor}`)) continue;
      const startAt = parseLocalDateTime(cursor, schedule.startTime, scheduleTimeZone);
      const endAt = parseLocalDateTime(cursor, schedule.endTime, scheduleTimeZone);
      if (!startAt || !endAt || endAt <= startAt) continue;
      const virtual = {
        _id: `occ_${schedule._id}_${cursor}`,
        scheduleId: schedule._id,
        occurrenceDate: cursor,
        tenantId: schedule.tenantId,
        businessId: schedule.businessId,
        ownerId: schedule.ownerId,
        memberId: schedule.memberId,
        title: schedule.title,
        startAt,
        endAt,
        notes: schedule.notes || '',
        status: 'Scheduled',
        rescheduled: false,
        repeat: schedule.repeat,
        weekdays: schedule.weekdays || [],
        endDate: schedule.endDate || '',
        createdAt: schedule.createdAt,
        updatedAt: schedule.updatedAt,
        isRecurringOccurrence: true
      };
      results.set(virtual._id, serializeSession(virtual));
    }
  }

  let sessions = [...results.values()];
  if (options.memberId) sessions = sessions.filter(session =>
    String(session.memberId?._id || session.memberId) === String(options.memberId)
  );
  const requestedStatus = String(options.status || '');
  if (requestedStatus && requestedStatus !== 'All') {
    if (requestedStatus === 'Rescheduled') {
      sessions = sessions.filter(session => session.rescheduled);
    } else {
      const status = requestedStatus === 'Pending' ? 'Scheduled' : requestedStatus;
      sessions = sessions.filter(session => session.status === status);
    }
  }
  return sessions.sort((left, right) => new Date(left.startAt) - new Date(right.startAt));
};

exports.getTrainerSessionsForRange = getTrainerSessionsForRange;

const serializeSession = session => {
  const member = session.memberId && typeof session.memberId === 'object' ? session.memberId : null;
  return {
    ...session,
    client: member ? {
      _id: member._id,
      fullName: member.fullName,
      phone: member.phone,
      memberId: member.memberId,
      gender: member.gender
    } : null
  };
};

const getReminderStatus = (session, now) => {
  if (session.status === 'Completed') return 'Completed';
  if (session.status === 'Cancelled') return 'Cancelled';
  if (session.status === 'Paused') return 'Skipped';
  if (session.whatsAppOpenedAt) return 'WhatsApp Opened';
  if (session.rescheduled) return 'Rescheduled';
  return new Date(session.startAt).getTime() - 30 * 60 * 1000 <= now.getTime()
    ? 'Reminder Due'
    : 'Upcoming';
};

const serializeSessionReminder = (session, now) => {
  const reminderDueAt = new Date(new Date(session.startAt).getTime() - 30 * 60 * 1000);
  return {
    ...session,
    reminderDueAt,
    reminderStatus: getReminderStatus(session, now),
    reminderAvailable: session.status === 'Scheduled'
      && reminderDueAt <= now
      && new Date(session.startAt) > now
  };
};

const getDueTrainerSessionReminders = async (req, business, now) => {
  const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
  const until = new Date(now.getTime() + 30 * 60 * 1000);
  const fromDate = dateString(getLocalDateParts(now, timeZone));
  const toDate = dateString(getLocalDateParts(until, timeZone));
  const occurrenceDates = [...new Set([fromDate, toDate])];
  const scope = {
    tenantId: req.tenantId,
    businessId: req.owner.businessId,
    ownerId: req.owner._id
  };
  const schedules = await TrainerSessionSchedule.find({
    ...scope,
    status: 'Active',
    startDate: { $lte: toDate },
    $or: [{ endDate: '' }, { endDate: { $gte: fromDate } }]
  }).populate('memberId', 'fullName phone memberId gender').lean();

  const virtualOccurrences = [];
  for (const schedule of schedules) {
    const scheduleTimeZone = isValidTimeZone(schedule.timezone) ? schedule.timezone : timeZone;
    for (const occurrenceDate of occurrenceDates) {
      if (!scheduleMatchesDate(schedule, occurrenceDate)) continue;
      const startAt = parseLocalDateTime(occurrenceDate, schedule.startTime, scheduleTimeZone);
      const endAt = parseLocalDateTime(occurrenceDate, schedule.endTime, scheduleTimeZone);
      if (!startAt || !endAt || endAt <= startAt || startAt <= now || startAt > until) continue;
      virtualOccurrences.push({
        _id: `occ_${schedule._id}_${occurrenceDate}`,
        scheduleId: schedule._id,
        occurrenceDate,
        tenantId: schedule.tenantId,
        businessId: schedule.businessId,
        ownerId: schedule.ownerId,
        memberId: schedule.memberId,
        title: schedule.title,
        startAt,
        endAt,
        notes: schedule.notes || '',
        status: 'Scheduled',
        rescheduled: false,
        whatsAppOpenedAt: null
      });
    }
  }

  
  const sessions = await TrainerSession.find({
    ...scope,
    status: 'Scheduled',
    startAt: { $gt: now, $lte: until }
  }).populate('memberId', 'fullName phone memberId gender').sort({ startAt: 1 }).lean();
  const exceptions = virtualOccurrences.length
    ? await TrainerSession.find({
      ...scope,
      scheduleId: { $in: [...new Set(virtualOccurrences.map(session => session.scheduleId))] },
      occurrenceDate: { $in: [...new Set(virtualOccurrences.map(session => session.occurrenceDate))] }
    }).select('scheduleId occurrenceDate').lean()
    : [];
  const suppressed = new Set(exceptions.map(session => `${session.scheduleId}:${session.occurrenceDate}`));
  const results = new Map(sessions.map(session => [String(session._id), serializeSession(session)]));
  virtualOccurrences.forEach(session => {
    if (!suppressed.has(`${session.scheduleId}:${session.occurrenceDate}`)) {
      results.set(session._id, serializeSession(session));
    }
  });

  return [...results.values()]
    .filter(session => session.status === 'Scheduled'
      && new Date(session.startAt) > now
      && new Date(session.startAt) <= until)
    .sort((left, right) => new Date(left.startAt) - new Date(right.startAt))
    .map(session => serializeSessionReminder(session, now));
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
    if (!pkg.memberId || !pkg.startDate || !pkg.endDate || (frequencyOnly && !pkg.totalFeeMinor)) continue;
    const start = utcDateParts(pkg.startDate);
    const endLimit = pkg.status === 'Expired' && pkg.endDate
      ? utcDateParts(pkg.endDate)
      : nowParts;
    let year = start.year;
    let month = start.month;
    while (year < endLimit.year || (year === endLimit.year && month <= endLimit.month)) {
      const dueDate = new Date(pkg.endDate);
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

exports.getPTBiometricStatus = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    if (!validId(req.params.memberId)) {
      return res.status(400).json({ success: false, code: 'INVALID_MEMBER', message: 'Invalid member ID.' });
    }
    const owned = await getOwnedPTMember(req, req.params.memberId);
    if (owned.error) {
      return res.status(owned.status).json({
        success: false,
        code: owned.error,
        message: owned.error === 'MEMBER_NOT_OWNED' ? 'Member belongs to another trainer.' : 'Personal Training client not found.'
      });
    }
    const credential = await BiometricCredential.findOne({
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      memberId: owned.member._id,
      biometricType: 'Face',
      registrationStatus: 'Active',
      consentStatus: 'Granted'
    }).sort({ updatedAt: -1 }).select('registrationStatus modelVersion registeredAt updatedAt');
    const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
    const plan = getPTPlanValidity(owned.packageRow, new Date(), timeZone);
    return res.json({
      success: true,
      status: !credential ? 'NotRegistered'
        : credential.modelVersion !== FACE_MODEL_VERSION ? 'MigrationRequired' : 'Registered',
      registeredAt: credential?.registeredAt || null,
      plan
    });
  } catch (error) {
    console.error('PT biometric status error:', error);
    return res.status(500).json({ success: false, code: 'BIOMETRIC_STATUS_FAILED', message: 'Unable to load biometric status.' });
  }
};

exports.getPTBiometricStatuses = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const rawIds = String(req.query.memberIds || '').split(',').map(id => id.trim()).filter(Boolean).slice(0, 100);
    const memberIds = [...new Set(rawIds)].filter(validId);
    if (!memberIds.length) return res.json({ success: true, statuses: {} });
    const members = await Member.find({
      _id: { $in: memberIds },
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      deletedAt: null
    }).select('_id assignedTrainerId').lean();
    const authorizedIds = new Set();
    for (const member of members) {
      const owned = await getOwnedPTMember(req, member._id);
      if (!owned.error) authorizedIds.add(String(member._id));
    }
    const credentials = await BiometricCredential.find({
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      memberId: { $in: [...authorizedIds].map(id => new mongoose.Types.ObjectId(id)) },
      biometricType: 'Face',
      registrationStatus: 'Active',
      consentStatus: 'Granted'
    }).sort({ memberId: 1, updatedAt: -1 })
      .select('memberId registrationStatus modelVersion registeredAt updatedAt').lean();
    const byMember = new Map();
    for (const credential of credentials) {
      const key = String(credential.memberId);
      if (!byMember.has(key)) byMember.set(key, credential);
    }
    const statuses = {};
    for (const memberId of authorizedIds) {
      const credential = byMember.get(memberId);
      statuses[memberId] = !credential
        ? { status: 'NotRegistered', registeredAt: null }
        : credential.modelVersion !== FACE_MODEL_VERSION
          ? { status: 'MigrationRequired', registeredAt: credential.registeredAt }
          : { status: 'Registered', registeredAt: credential.registeredAt };
    }
    return res.json({ success: true, statuses });
  } catch (error) {
    console.error('PT biometric statuses error:', error);
    return res.status(500).json({ success: false, code: 'BIOMETRIC_STATUS_FAILED', message: 'Unable to load biometric statuses.' });
  }
};

exports.registerPTFace = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const owned = await getOwnedPTMember(req, req.params.memberId);
    if (owned.error) {
      return res.status(owned.status).json({
        success: false,
        code: owned.error,
        message: owned.error === 'MEMBER_NOT_OWNED' ? 'Member belongs to another trainer.' : 'Personal Training client not found.'
      });
    }
    const { images, consentGranted, consentTextVersion } = req.body || {};
    if (!Array.isArray(images) || images.length !== 3 || images.some(image => typeof image !== 'string')) {
      return res.status(400).json({ success: false, code: 'INVALID_FACE_IMAGES', message: 'Three valid camera samples are required for face registration.' });
    }
    if (consentGranted !== true) {
      return res.status(400).json({ success: false, code: 'CONSENT_REQUIRED', message: 'Informed member consent is required.' });
    }
    const consentVersion = String(consentTextVersion || '').trim();
    if (!consentVersion || consentVersion.length > 100) {
      return res.status(400).json({ success: false, code: 'CONSENT_VERSION_REQUIRED', message: 'Consent text version is required.' });
    }
    if (!config.biometricTemplateKeyConfigured) {
      return res.status(503).json({ success: false, code: 'BIOMETRIC_ENCRYPTION_UNAVAILABLE', message: 'Face registration is temporarily unavailable.' });
    }
    if (owned.member.status !== 'Active') {
      return res.status(403).json({ success: false, code: 'MEMBER_INACTIVE', message: 'Only active Personal Training members can register a face.' });
    }
    const descriptor = faceRecognition.assertGeneratedDescriptor(await faceRecognition.descriptorFromImages(images));
    const outcome = await enrollFaceTemplate({
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      memberId: owned.member._id,
      descriptor,
      consentTextVersion: consentVersion,
      createdBy: req.owner._id,
      replaceExisting: req.body?.replaceExisting === true
    });
    if (outcome.status === 'duplicate-face') {
      return res.status(409).json({ success: false, code: 'DUPLICATE_FACE_DETECTED', message: 'This face is already registered with another member.' });
    }
    if (outcome.status === 'already-registered') {
      return res.status(409).json({ success: false, code: 'FACE_ALREADY_REGISTERED', message: 'This member already has a registered face.' });
    }
    if (outcome.status === 'migration-required') {
      return res.status(409).json({ success: false, code: 'FACE_REREGISTRATION_REQUIRED', message: 'This member must be re-enrolled with the current face recognition model.' });
    }
    return res.status(201).json({
      success: true,
      status: 'Registered',
      registeredAt: outcome.registeredAt,
      modelVersion: FACE_MODEL_VERSION,
      message: 'Face registration saved securely.'
    });
  } catch (error) {
    if (error instanceof faceRecognition.FaceRecognitionError || error instanceof BiometricIdentityError) {
      return res.status(error.status || 503).json({
        success: false,
        code: error.code,
        message: error.code === 'NO_FACE' || error.code === 'MULTIPLE_FACES'
          ? 'Unable to process face. Please try again.'
          : 'Face registration is temporarily unavailable.'
      });
    }
    console.error('PT face registration failed:', { code: error?.code || 'BIOMETRIC_ERROR' });
    return res.status(503).json({ success: false, code: 'BIOMETRIC_SAVE_FAILED', message: 'Face registration could not be saved. Please retry.' });
  }
};

exports.removePTFace = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const owned = await getOwnedPTMember(req, req.params.memberId);
    if (owned.error) {
      return res.status(owned.status).json({ success: false, code: owned.error, message: 'Personal Training client not found.' });
    }
    await revokeFaceTemplates(req.tenantId, req.owner.businessId, owned.member._id, req.owner._id);
    return res.json({ success: true, message: 'Face registration removed.' });
  } catch (error) {
    console.error('PT face removal failed:', error);
    return res.status(503).json({ success: false, code: 'BIOMETRIC_REMOVE_FAILED', message: 'Face registration could not be removed.' });
  }
};

exports.getPTBiometricManagement = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
    const today = getLocalDateParts(new Date(), timeZone);
    const todayKey = `${today.year}-${String(today.month).padStart(2, '0')}-${String(today.day).padStart(2, '0')}`;
    const dayBounds = getAttendanceDayBounds(new Date(), timeZone);
    const search = String(req.query.search || '').trim().slice(0, 100);
    const filter = String(req.query.filter || 'all');
    const packages = await TrainerPTPackage.find({
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      status: { $ne: 'Cancelled' }
    }).sort({ memberId: 1, startDate: -1, createdAt: -1 }).lean();
    const latestByMember = new Map();
    for (const packageRow of packages) {
      const key = String(packageRow.memberId);
      if (!latestByMember.has(key)) latestByMember.set(key, packageRow);
    }
    const memberIds = [...latestByMember.keys()].map(id => new mongoose.Types.ObjectId(id));
    if (!memberIds.length) {
      return res.json({
        success: true,
        timeZone,
        summary: { total: 0, registered: 0, activePlan: 0, expiredPlan: 0, notRegistered: 0, attendanceToday: 0 },
        members: []
      });
    }
    const memberFilter = {
      _id: { $in: memberIds },
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      deletedAt: null
    };
    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      memberFilter.$or = [
        { fullName: { $regex: escaped, $options: 'i' } },
        { phone: { $regex: escaped, $options: 'i' } },
        { legacyMemberId: { $regex: escaped, $options: 'i' } }
      ];
    }
    const [members, credentials, attendance] = await Promise.all([
      Member.find(memberFilter).select('_id fullName phone legacyMemberId status assignedTrainerId').lean(),
      BiometricCredential.find({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        memberId: { $in: memberIds },
        biometricType: 'Face',
        registrationStatus: 'Active',
        consentStatus: 'Granted'
      }).sort({ memberId: 1, updatedAt: -1 })
        .select('memberId modelVersion registeredAt updatedAt').lean(),
      Attendance.find({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        memberId: { $in: memberIds },
        attendanceDate: { $gte: dayBounds.start, $lt: dayBounds.nextStart }
      }).sort({ checkIn: -1 }).select('memberId checkIn checkOut attendanceType').lean()
    ]);
    const credentialByMember = new Map();
    for (const credential of credentials) {
      const key = String(credential.memberId);
      if (!credentialByMember.has(key)) credentialByMember.set(key, credential);
    }
    const attendanceByMember = new Map();
    for (const row of attendance) {
      const key = String(row.memberId);
      if (!attendanceByMember.has(key)) attendanceByMember.set(key, row);
    }
    const rows = [];
    for (const member of members) {
      const key = String(member._id);
      const packageRow = latestByMember.get(key);
      if (!packageRow) continue;
      if (packageRow.trainerId && String(packageRow.trainerId) !== String(req.owner._id)) {
        if (!member.assignedTrainerId || String(member.assignedTrainerId) === String(req.owner._id)) continue;
      }
      const credential = credentialByMember.get(key);
      const plan = getPTPlanValidity(packageRow, new Date(), timeZone);
      const registrationStatus = !credential
        ? 'Not Registered'
        : credential.modelVersion !== FACE_MODEL_VERSION ? 'Migration Required' : 'Registered';
      const lastAttendance = attendanceByMember.get(key);
      const row = {
        memberId: key,
        publicId: member.legacyMemberId || key,
        name: member.fullName,
        phone: member.phone,
        registrationStatus,
        registeredAt: credential?.registeredAt || null,
        planStartDate: plan.startDate,
        planEndDate: plan.endDate,
        planStatus: plan.status,
        lastAttendance: lastAttendance?.checkIn || null,
        lastAttendanceType: lastAttendance?.attendanceType || null
      };
      if (filter === 'registered' && registrationStatus === 'Not Registered') continue;
      if (filter === 'not-registered' && registrationStatus !== 'Not Registered') continue;
      if (filter === 'active' && plan.status !== 'Active') continue;
      if (filter === 'expired' && plan.status !== 'Expired') continue;
      if (filter === 'not-started' && plan.status !== 'NotStarted') continue;
      rows.push(row);
    }
    rows.sort((left, right) => left.name.localeCompare(right.name));
    const summary = {
      total: rows.length,
      registered: rows.filter(row => row.registrationStatus === 'Registered').length,
      activePlan: rows.filter(row => row.planStatus === 'Active').length,
      expiredPlan: rows.filter(row => row.planStatus === 'Expired').length,
      notRegistered: rows.filter(row => row.registrationStatus === 'Not Registered').length,
      attendanceToday: rows.filter(row => row.lastAttendance).length
    };
    return res.json({ success: true, timeZone, today: todayKey, summary, members: rows });
  } catch (error) {
    console.error('PT biometric management error:', error);
    return res.status(500).json({ success: false, code: 'BIOMETRIC_MANAGEMENT_FAILED', message: 'Unable to load biometric management data.' });
  }
};

exports.ptFaceAttendance = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const action = req.params.action === 'check-out' ? 'check-out' : 'check-in';
    if (!['check-in', 'check-out'].includes(req.params.action)) {
      return res.status(400).json({ success: false, code: 'INVALID_BIOMETRIC_ACTION', message: 'Invalid biometric attendance action.' });
    }
    const image = req.body?.image;
    if (typeof image !== 'string') {
      return res.status(400).json({ success: false, code: 'INVALID_FACE_IMAGE', message: 'A valid camera image is required.' });
    }
    if (!config.biometricTemplateKeyConfigured) {
      return res.status(503).json({ success: false, code: 'BIOMETRIC_ENCRYPTION_UNAVAILABLE', message: 'Face recognition is temporarily unavailable.' });
    }
    const descriptor = faceRecognition.assertGeneratedDescriptor(await faceRecognition.descriptorFromImage(image));
    const records = await getActiveCredentials(req.tenantId, req.owner.businessId);
    if (!records.length) {
      return res.status(404).json({ success: false, code: 'UNKNOWN_FACE', message: 'Face not recognized. Please register the member first.' });
    }
    const comparison = compareFaceDescriptor(descriptor, records);
    if (comparison.status === 'unknown') {
      return res.status(404).json({ success: false, code: 'UNKNOWN_FACE', message: 'Face not recognized. Please try again.' });
    }
    if (comparison.status === 'duplicate-identity') {
      return res.status(409).json({ success: false, code: 'DUPLICATE_BIOMETRIC_IDENTITY', message: 'Unable to verify identity. Please contact staff.' });
    }
    if (comparison.status === 'ambiguous') {
      return res.status(409).json({ success: false, code: 'AMBIGUOUS_FACE', message: 'Unable to verify identity. Please reposition your face.' });
    }
    const record = comparison.best.record;
    if ((record.subjectType || 'Member') !== 'Member' || !record.memberId) {
      return res.status(404).json({ success: false, code: 'UNKNOWN_FACE', message: 'Face not recognized.' });
    }
    const owned = await getOwnedPTMember(req, record.memberId, { allowMissingPackage: true });
    if (owned.error) {
      return res.status(owned.status).json({
        success: false,
        code: owned.error,
        message: owned.error === 'MEMBER_NOT_OWNED' ? 'Member belongs to another trainer.' : 'Personal Training client not found.'
      });
    }
    const now = new Date();
    const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
    const dayStart = getAttendanceDayBounds(now, timeZone).start;
    if (action === 'check-out') {
      const openAttendance = await Attendance.findOne({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        memberId: owned.member._id,
        attendanceDate: dayStart,
        checkOut: null
      }).sort({ checkIn: -1 });
      if (!openAttendance) {
        return res.status(409).json({
          success: false,
          code: 'CHECK_OUT_WITHOUT_CHECK_IN',
          message: 'No open check-in found for this member.',
          member: { id: String(owned.member._id), fullName: owned.member.fullName }
        });
      }
      const checkOutAt = new Date(Math.max(now.getTime(), openAttendance.checkIn.getTime()));
      const durationMinutes = Math.max(0, Math.floor((checkOutAt.getTime() - openAttendance.checkIn.getTime()) / 60000));
      await Attendance.updateOne({
        _id: openAttendance._id,
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        checkOut: null
      }, {
        $set: { checkOut: checkOutAt, checkoutType: 'MANUAL', durationMinutes }
      });
      return res.json({
        success: true,
        code: 'CHECK_OUT_SUCCESS',
        message: 'Member check-out successful.',
        member: { id: String(owned.member._id), fullName: owned.member.fullName },
        checkOutTime: checkOutAt
      });
    }
    if (owned.member.status !== 'Active') {
      return res.status(403).json({ success: false, code: 'MEMBER_INACTIVE', message: 'Member access is inactive or blocked.' });
    }
    const openAttendance = await Attendance.findOne({
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      memberId: owned.member._id,
      attendanceDate: dayStart,
      checkOut: null
    }).sort({ checkIn: -1 });
    if (openAttendance) {
      return res.status(409).json({
        success: false,
        code: 'ALREADY_CHECKED_IN',
        message: 'Member is already checked in.',
        member: { id: String(owned.member._id), fullName: owned.member.fullName },
        checkInTime: openAttendance.checkIn
      });
    }
    const [attendance] = await Attendance.create([{
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      memberId: owned.member._id,
      subjectType: 'Member',
      subjectId: owned.member._id,
      subjectRef: 'Member',
      attendanceDate: dayStart,
      checkIn: now,
      attendanceType: 'Biometric',
      status: 'Present',
      notes: 'Personal Trainer face recognition check-in',
      createdBy: req.owner._id
    }]);
    return res.status(201).json({
      success: true,
      code: 'ATTENDANCE_SUCCESS',
      message: 'Attendance Marked Successfully',
      member: { id: String(owned.member._id), fullName: owned.member.fullName },
      checkInTime: attendance.checkIn
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        code: 'ALREADY_CHECKED_IN',
        message: 'Duplicate check-in is not allowed.'
      });
    }
    if (error instanceof faceRecognition.FaceRecognitionError) {
      return res.status(error.status).json({
        success: false,
        code: error.code,
        message: error.code === 'NO_FACE' ? 'Face not recognized. Please try again.' : 'Unable to verify identity. Please reposition your face.'
      });
    }
    if (error instanceof BiometricIdentityError) {
      return res.status(error.status).json({ success: false, code: error.code, message: 'Unable to verify the face.' });
    }
    console.error('PT face attendance failed:', { code: error?.code || 'BIOMETRIC_ERROR' });
    return res.status(503).json({ success: false, code: 'BIOMETRIC_SERVICE_UNAVAILABLE', message: 'Face attendance is temporarily unavailable.' });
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
    }).select('_id fullName phone gender legacyMemberId joiningDate status').lean();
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
        gender: member.gender,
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
      { $project: { fullName: 1, phone: 1, gender: 1, dateOfBirth: 1 } }
    ]);
    return res.json({
      success: true,
      date: `${today.year}-${String(today.month).padStart(2, '0')}-${String(today.day).padStart(2, '0')}`,
      timeZone,
      members: members.map(member => ({
        _id: member._id,
        fullName: member.fullName,
        phone: member.phone,
        gender: member.gender,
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
      const [memberResults, activeEnquiries, totalNotes, totalFeedback] = await Promise.all([
        Member.aggregate([
          { $match: { tenantId: req.tenantId, businessId: req.owner.businessId, deletedAt: null } },
          {
            $group: {
              _id: null,
              total: { $sum: 1 },
              active: { $sum: { $cond: [{ $eq: ['$status', 'Active'] }, 1, 0] } }
            }
          }
        ]),
        Enquiry.countDocuments({
          tenantId: req.tenantId,
          businessId: req.owner.businessId,
          deletedAt: null,
          status: { $nin: ['CONVERTED', 'LOST'] }
        }),
        PersonalNote.countDocuments({
          tenantId: req.tenantId,
          businessId: req.owner.businessId,
          ownerId: req.owner._id
        }),
        Feedback.countDocuments({
          tenantId: req.tenantId,
          businessId: req.owner.businessId,
          trainerId: req.owner._id
        })
      ]);
      const result = memberResults[0];
      return res.json({
        success: true,
        summary: {
          totalMembers: result?.total || 0,
          activeMembers: result?.active || 0,
          inactiveMembers: Math.max(0, (result?.total || 0) - (result?.active || 0))
        },
        moduleOverview: {
          activeEnquiries,
          totalNotes,
          totalFeedback,
          settings: {
            businessName: business.businessName,
            status: business.status
          }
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
      const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
      const today = dateString(getLocalDateParts(new Date(), timeZone));
      const sessions = await getTrainerSessionsForRange(req, business, today, today, { status: 'Scheduled' });
      const todaySessions = sessions || [];
      return res.json({
        success: true,
        timeZone,
        todayCount: todaySessions.length,
        upcomingSessions: todaySessions.slice(0, 5)
      });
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
                  { $project: { fullName: 1, phone: 1, gender: 1, legacyMemberId: 1 } }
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
                totalTrainingPlans: { $sum: 1 },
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
              gender: plan.member.gender,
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
            totalTrainingPlans: counts.totalTrainingPlans || 0,
            expiringInNext5Days: counts.expiringInNext5Days || 0,
            expiringToday: counts.expiringToday || 0,
            alreadyExpired: counts.alreadyExpired || 0
          },
          pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) }
        });
      }

      const packages = await TrainerPTPackage.find(packageFilter)
        .select('memberId packageName endDate totalFeeMinor status')
        .populate('memberId', 'fullName phone gender legacyMemberId')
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
            totalTrainingPlans: allRelevant.length,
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
        totalTrainingPlans: allRelevant.length,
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
    let from = String(req.query.date || dateString(getLocalDateParts(new Date(), timeZone)));
    let to = from;
    if (req.query.view === 'week') {
      const parsed = parseDateParts(from);
      if (!parsed) return res.status(400).json({ success: false, message: 'Invalid date filter' });
      const day = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day)).getUTCDay();
      from = nextDateString(from, -((day + 6) % 7));
      to = nextDateString(from, 6);
    }
    if (!parseDateParts(from) || !parseDateParts(to)) {
      return res.status(400).json({ success: false, message: 'Invalid date filter' });
    }
    const sessions = await getTrainerSessionsForRange(req, business, from, to, {
      status: req.query.status,
      search: req.query.search
    });
    const now = new Date();
    return res.json({
      success: true,
      timeZone,
      from,
      to,
      sessions: (sessions || []).map(session => serializeSessionReminder(session, now))
    });
  } catch (error) {
    console.error('List trainer sessions error:', error);
    return res.status(500).json({ success: false, message: 'Unable to load sessions' });
  }
};

exports.listDueSessionReminders = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
    const reminders = await getDueTrainerSessionReminders(req, business, new Date());
    return res.json({ success: true, timeZone, reminders });
  } catch (error) {
    console.error('List Personal Trainer session reminders error:', error);
    return res.status(500).json({ success: false, message: 'Unable to load session reminders' });
  }
};

exports.listSessionReminderHistory = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
    const now = new Date();
    const today = dateString(getLocalDateParts(now, timeZone));
    const from = nextDateString(today, -30);
    const sessions = await getTrainerSessionsForRange(req, business, from, today);
    const reminders = (sessions || [])
      .filter(session => new Date(session.startAt) <= now
        && new Date(session.startAt).getTime() - 30 * 60 * 1000 <= now.getTime())
      .map(session => serializeSessionReminder(session, now))
      .sort((left, right) => new Date(right.startAt) - new Date(left.startAt))
      .slice(0, 50)
      .map(session => ({
        ...session,
        reminderAction: session.whatsAppOpenedAt
          ? 'WhatsApp Opened'
          : session.status === 'Completed'
            ? 'Session Completed'
            : session.status === 'Cancelled'
              ? 'Cancelled'
              : session.rescheduled
                ? 'Rescheduled'
                : 'Reminder Due'
      }));
    return res.json({ success: true, timeZone, reminders });
  } catch (error) {
    console.error('List Personal Trainer reminder history error:', error);
    return res.status(500).json({ success: false, message: 'Unable to load reminder history' });
  }
};

exports.markSessionReminderOpened = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const now = new Date();
    const until = new Date(now.getTime() + 30 * 60 * 1000);
    const scope = {
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      ownerId: req.owner._id
    };
    const { sessionId, scheduleId, occurrenceDate } = req.body || {};
    if (sessionId && (scheduleId || occurrenceDate)) {
      return res.status(400).json({ success: false, message: 'Provide one session occurrence only' });
    }

    if (sessionId) {
      if (!validId(sessionId)) return res.status(400).json({ success: false, message: 'Invalid session ID' });
      const session = await TrainerSession.findOne({
        ...scope,
        _id: sessionId,
        scheduleId: null,
        status: 'Scheduled'
      }).populate('memberId', 'fullName phone memberId');
      if (!session) return res.status(404).json({ success: false, message: 'Scheduled session not found' });
      if (new Date(session.startAt) <= now || new Date(session.startAt) > until) {
        return res.status(409).json({ success: false, message: 'WhatsApp reminders are available during the 30 minutes before a session starts' });
      }
      if (!session.whatsAppOpenedAt) {
        session.whatsAppOpenedAt = now;
        await session.save();
      }
      const record = session.toObject ? session.toObject() : session;
      return res.json({ success: true, session: serializeSession(record) });
    }

    if (!validId(scheduleId) || !parseDateParts(occurrenceDate)) {
      return res.status(400).json({ success: false, message: 'Select a valid recurring session occurrence' });
    }
    const schedule = await TrainerSessionSchedule.findOne({
      _id: scheduleId,
      ...scope
    });
    if (!schedule) return res.status(404).json({ success: false, message: 'Schedule not found' });
    if (schedule.status !== 'Active') {
      return res.status(409).json({ success: false, message: 'This recurring schedule is not active' });
    }
    const occurrence = await getOccurrencePayload(req, res, schedule, occurrenceDate);
    if (!occurrence) return;
    const timeZone = isValidTimeZone(schedule.timezone)
      ? schedule.timezone
      : isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
    const startAt = occurrence.existing?.startAt
      || parseLocalDateTime(occurrenceDate, schedule.startTime, timeZone);
    const endAt = occurrence.existing?.endAt
      || parseLocalDateTime(occurrenceDate, schedule.endTime, timeZone);
    if (!startAt || !endAt || endAt <= startAt) {
      return res.status(400).json({ success: false, message: 'Recurring occurrence time is invalid' });
    }
    if (startAt <= now || startAt > until) {
      return res.status(409).json({ success: false, message: 'WhatsApp reminders are available during the 30 minutes before a session starts' });
    }
    const session = occurrence.existing || new TrainerSession({
      ...occurrence.scope,
      ...scope,
      memberId: schedule.memberId,
      title: schedule.title,
      startAt,
      endAt,
      notes: schedule.notes || '',
      status: 'Scheduled',
      rescheduled: false
    });
    if (!session.whatsAppOpenedAt) {
      session.whatsAppOpenedAt = now;
      await session.save();
    }
    const record = session.toObject ? session.toObject() : session;
    return res.json({ success: true, session: serializeSession(record) });
  } catch (error) {
    console.error('Mark Personal Trainer reminder opened error:', error);
    if (error?.code === 11000) {
      return res.status(409).json({ success: false, message: 'This session occurrence was already updated' });
    }
    return res.status(500).json({ success: false, message: 'Unable to record WhatsApp reminder action' });
  }
};

exports.listSessionHistory = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
    const today = dateString(getLocalDateParts(new Date(), timeZone));
    const from = String(req.query.from || nextDateString(today, -30));
    const to = String(req.query.to || nextDateString(today, 30));
    const fromParts = parseDateParts(from);
    const toParts = parseDateParts(to);
    if (!fromParts || !toParts || from > to) {
      return res.status(400).json({ success: false, message: 'Enter a valid date range' });
    }
    const days = (Date.UTC(toParts.year, toParts.month - 1, toParts.day)
      - Date.UTC(fromParts.year, fromParts.month - 1, fromParts.day)) / 86400000;
    if (days > 365) return res.status(400).json({ success: false, message: 'History date range cannot exceed 366 days' });
    const page = Math.max(1, Math.min(100000, Number.parseInt(req.query.page, 10) || 1));
    const limit = Math.max(1, Math.min(100, Number.parseInt(req.query.limit, 10) || 25));
    const sessions = await getTrainerSessionsForRange(req, business, from, to, {
      status: req.query.status,
      search: req.query.search,
      memberId: req.query.memberId
    });
    const total = (sessions || []).length;
    return res.json({
      success: true,
      timeZone,
      sessions: (sessions || []).slice((page - 1) * limit, page * limit),
      pagination: { page, limit, total, pages: Math.ceil(total / limit) }
    });
  } catch (error) {
    console.error('List trainer session history error:', error);
    return res.status(500).json({ success: false, message: 'Unable to load session history' });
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
    const sessionTitle = String(title || '').trim();
    const sessionNotes = String(notes || '').trim();
    if (!sessionTitle || sessionTitle.length > 120) {
      return res.status(400).json({ success: false, message: 'Session title is required and must be 120 characters or fewer' });
    }
    if (sessionNotes.length > 2000) return res.status(400).json({ success: false, message: 'Notes must be 2,000 characters or fewer' });
    if (!parseDateParts(date)) return res.status(400).json({ success: false, message: 'Enter a valid date' });
    if (!['none', 'daily', 'weekly', 'custom'].includes(repeat)) {
      return res.status(400).json({ success: false, message: 'Invalid repeat option' });
    }
    const normalizedWeekdays = Array.isArray(weekdays)
      ? [...new Set(weekdays.map(Number).filter(day => Number.isInteger(day) && day >= 0 && day <= 6))]
      : [];
    if ((repeat === 'weekly' || repeat === 'custom') && normalizedWeekdays.length === 0) {
      const parts = parseDateParts(date);
      normalizedWeekdays.push(new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay());
    }
    if (repeat === 'custom' && !normalizedWeekdays.length) {
      return res.status(400).json({ success: false, message: 'Select at least one weekday' });
    }
    if (endDate && (!parseDateParts(endDate) || endDate < date)) {
      return res.status(400).json({ success: false, message: 'End date must be on or after the start date' });
    }
    const startAt = parseLocalDateTime(date, startTime, timeZone);
    const endAt = parseLocalDateTime(date, endTime, timeZone);
    if (!startAt || !endAt) return res.status(400).json({ success: false, message: 'Enter a valid date and time' });
    if (endAt <= startAt) {
      return res.status(400).json({
        success: false,
        message: 'End time must be later than start time; overnight sessions are not supported'
      });
    }
    const member = await Member.findOne({
      _id: memberId,
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      deletedAt: null
    }).select('_id').lean();
    if (!member) return res.status(404).json({ success: false, message: 'Client not found in this business' });

    if (repeat === 'none') {
      const duplicate = await TrainerSession.exists({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        ownerId: req.owner._id,
        memberId: member._id,
        scheduleId: null,
        status: 'Scheduled',
        startAt,
        endAt
      });
      if (duplicate) {
        return res.status(409).json({
          success: false,
          code: 'SESSION_DUPLICATE',
          message: 'This client already has an active session at this exact time'
        });
      }
      const session = await TrainerSession.create({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        ownerId: req.owner._id,
        memberId: member._id,
        scheduleId: null,
        title: sessionTitle,
        startAt,
        endAt,
        notes: sessionNotes,
        status: 'Scheduled'
      });
      return res.status(201).json({ success: true, scheduleId: null, sessionsCreated: 1, session });
    }
    const schedule = await TrainerSessionSchedule.create({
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
    return res.status(201).json({ success: true, scheduleId: schedule._id, sessionsCreated: 1, schedule });
  } catch (error) {
    console.error('Create trainer session error:', error);
    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        code: 'SESSION_DUPLICATE',
        message: 'This client already has an active session at this exact time'
      });
    }
    if (error?.name === 'ValidationError') {
      const validationMessage = Object.values(error.errors || {})
        .map(item => item.message)
        .filter(Boolean)
        .join('; ');
      return res.status(400).json({ success: false, message: validationMessage || 'Session details are invalid' });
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
    if (session.status === 'Completed') {
      return res.status(409).json({ success: false, message: 'Completed sessions cannot be edited' });
    }

    const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
    const next = { ...req.body };
    if (next.memberId !== undefined) {
      if (!validId(next.memberId)) return res.status(400).json({ success: false, message: 'Select a valid client' });
      const member = await Member.findOne({ _id: next.memberId, tenantId: req.tenantId, businessId: req.owner.businessId, deletedAt: null }).select('_id').lean();
      if (!member) return res.status(404).json({ success: false, message: 'Client not found in this business' });
      if (String(session.memberId) !== String(member._id)) session.whatsAppOpenedAt = null;
      session.memberId = member._id;
    }
    if (next.title !== undefined) {
      if (!String(next.title).trim()) return res.status(400).json({ success: false, message: 'Session title is required' });
      session.title = String(next.title).trim();
    }
    if (next.notes !== undefined) session.notes = String(next.notes).trim().slice(0, 2000);
    if (['Scheduled', 'Completed', 'Cancelled'].includes(next.status)) {
      session.status = next.status;
      session.completedAt = next.status === 'Completed' ? (session.completedAt || new Date()) : null;
    }
    if (next.date !== undefined || next.startTime !== undefined || next.endTime !== undefined) {
      const originalDate = dateString(getLocalDateParts(session.startAt, timeZone));
      const date = next.date || getLocalDateParts(session.startAt, timeZone);
      const targetDate = typeof date === 'string'
        ? date
        : `${date.year}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`;
      const startParts = getLocalDateParts(session.startAt, timeZone);
      const endParts = getLocalDateParts(session.endAt, timeZone);
      const startTime = next.startTime || `${String(startParts.hour).padStart(2, '0')}:${String(startParts.minute).padStart(2, '0')}`;
      const endTime = next.endTime || `${String(endParts.hour).padStart(2, '0')}:${String(endParts.minute).padStart(2, '0')}`;
      const startAt = parseLocalDateTime(targetDate, startTime, timeZone);
      const endAt = parseLocalDateTime(targetDate, endTime, timeZone);
      if (!startAt || !endAt) return res.status(400).json({ success: false, message: 'Enter a valid date and time' });
      if (endAt <= startAt) {
        return res.status(400).json({
          success: false,
          message: 'End time must be later than start time; overnight sessions are not supported'
        });
      }
      if (!session.scheduleId) {
        const memberId = next.memberId === undefined ? session.memberId : next.memberId;
        const duplicate = await TrainerSession.exists({
          _id: { $ne: session._id },
          tenantId: req.tenantId,
          businessId: req.owner.businessId,
          ownerId: req.owner._id,
          memberId,
          scheduleId: null,
          status: 'Scheduled',
          startAt,
          endAt
        });
        if (duplicate) {
          return res.status(409).json({
            success: false,
            code: 'SESSION_DUPLICATE',
            message: 'This client already has an active session at this exact time'
          });
        }
      }
      const actualDate = dateString(getLocalDateParts(startAt, timeZone));
      const timeChanged = new Date(session.startAt).getTime() !== startAt.getTime()
        || new Date(session.endAt).getTime() !== endAt.getTime();
      session.startAt = startAt;
      session.endAt = endAt;
      if (timeChanged) {
        session.whatsAppOpenedAt = null;
        session.rescheduled = true;
      }
      if (actualDate !== originalDate) {
        session.occurrenceDate = session.occurrenceDate || originalDate;
        session.rescheduled = true;
      }
    }
    await session.save();
    const result = await TrainerSession.findById(session._id).populate('memberId', 'fullName phone memberId').lean();
    return res.json({ success: true, session: serializeSession(result) });
  } catch (error) {
    console.error('Update trainer session error:', error);
    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        code: 'SESSION_DUPLICATE',
        message: 'This client already has an active session at this exact time'
      });
    }
    return res.status(500).json({ success: false, message: 'Unable to update session' });
  }
};

const getOwnedSchedule = async (req, res, scheduleId) => {
  if (!validId(scheduleId)) {
    res.status(400).json({ success: false, message: 'Invalid schedule ID' });
    return null;
  }
  const schedule = await TrainerSessionSchedule.findOne({
    _id: scheduleId,
    tenantId: req.tenantId,
    businessId: req.owner.businessId,
    ownerId: req.owner._id
  });
  if (!schedule) res.status(404).json({ success: false, message: 'Schedule not found' });
  return schedule;
};

const getOccurrencePayload = async (req, res, schedule, date) => {
  if (!parseDateParts(date) || !scheduleMatchesDate(schedule, date)) {
    res.status(400).json({ success: false, message: 'Date is not part of this recurring schedule' });
    return null;
  }
  const scope = {
    tenantId: req.tenantId,
    businessId: req.owner.businessId,
    ownerId: req.owner._id,
    scheduleId: schedule._id,
    occurrenceDate: date
  };
  const existing = await TrainerSession.findOne(scope);
  if (existing && existing.status !== 'Scheduled') {
    res.status(409).json({ success: false, message: `This occurrence is already ${existing.status.toLowerCase()}` });
    return null;
  }
  return { scope, existing };
};

const validateOccurrenceEdit = async (req, res, schedule, date, payload, timeZone) => {
  const targetDate = payload.date || date;
  if (!parseDateParts(targetDate)) {
    res.status(400).json({ success: false, message: 'Enter a valid session date' });
    return null;
  }
  const title = String(payload.title === undefined ? schedule.title : payload.title).trim();
  const notes = String(payload.notes === undefined ? schedule.notes : payload.notes).trim();
  if (!title || title.length > 120 || notes.length > 2000) {
    res.status(400).json({ success: false, message: 'Session title or notes are invalid' });
    return null;
  }
  let memberId = payload.memberId || schedule.memberId;
  if (!validId(memberId)) {
    res.status(400).json({ success: false, message: 'Select a valid client' });
    return null;
  }
  const member = await Member.findOne({
    _id: memberId,
    tenantId: req.tenantId,
    businessId: req.owner.businessId,
    deletedAt: null
  }).select('_id').lean();
  if (!member) {
    res.status(404).json({ success: false, message: 'Client not found in this business' });
    return null;
  }
  const startTime = payload.startTime || schedule.startTime;
  const endTime = payload.endTime || schedule.endTime;
  const startAt = parseLocalDateTime(targetDate, startTime, timeZone);
  const endAt = parseLocalDateTime(targetDate, endTime, timeZone);
  if (!startAt || !endAt || endAt <= startAt) {
    res.status(400).json({ success: false, message: 'End time must be later than start time' });
    return null;
  }
  return { targetDate, title, notes, memberId: member._id, startTime, endTime, startAt, endAt };
};

exports.completeSession = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    if (!validId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid session ID' });
    const scope = {
      _id: req.params.id,
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      ownerId: req.owner._id
    };
    const session = await TrainerSession.findOneAndUpdate(
      { ...scope, status: 'Scheduled' },
      { $set: { status: 'Completed', completedAt: new Date() } },
      { new: true }
    );
    if (!session) {
      const existing = await TrainerSession.exists(scope);
      return existing
        ? res.status(409).json({ success: false, message: 'Session is already completed or cancelled' })
        : res.status(404).json({ success: false, message: 'Session not found' });
    }
    return res.json({ success: true, session });
  } catch (error) {
    console.error('Complete trainer session error:', error);
    return res.status(500).json({ success: false, message: 'Unable to complete session' });
  }
};

exports.completeSessionOccurrence = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const schedule = await getOwnedSchedule(req, res, req.params.scheduleId);
    if (!schedule) return;
    const occurrence = await getOccurrencePayload(req, res, schedule, req.params.date);
    if (!occurrence) return;
    if (occurrence.existing) {
      const session = await TrainerSession.findOneAndUpdate(
        { ...occurrence.scope, status: 'Scheduled' },
        { $set: { status: 'Completed', completedAt: new Date() } },
        { new: true }
      );
      if (!session) return res.status(409).json({ success: false, message: 'This occurrence was already updated' });
      return res.json({ success: true, session });
    }
    const timeZone = isValidTimeZone(schedule.timezone)
      ? schedule.timezone
      : isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
    const startAt = parseLocalDateTime(req.params.date, schedule.startTime, timeZone);
    const endAt = parseLocalDateTime(req.params.date, schedule.endTime, timeZone);
    if (!startAt || !endAt) return res.status(400).json({ success: false, message: 'Recurring occurrence time is invalid' });
    const session = new TrainerSession({
      ...occurrence.scope,
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      ownerId: req.owner._id,
      memberId: schedule.memberId,
      title: schedule.title,
      startAt,
      endAt,
      notes: schedule.notes || '',
      status: 'Completed',
      completedAt: new Date(),
    });
    await session.save();
    return res.json({ success: true, session });
  } catch (error) {
    console.error('Complete recurring trainer session error:', error);
    if (error?.code === 11000) return res.status(409).json({ success: false, message: 'This occurrence was already updated' });
    return res.status(500).json({ success: false, message: 'Unable to complete session' });
  }
};

exports.cancelSession = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    if (!validId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid session ID' });
    const scope = {
      _id: req.params.id,
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      ownerId: req.owner._id
    };
    const session = await TrainerSession.findOneAndUpdate(
      { ...scope, status: 'Scheduled' },
      { $set: { status: 'Cancelled' } },
      { new: true }
    );
    if (!session) {
      const existing = await TrainerSession.exists(scope);
      return existing
        ? res.status(409).json({ success: false, message: 'Session is already completed or cancelled' })
        : res.status(404).json({ success: false, message: 'Session not found' });
    }
    return res.json({ success: true, session });
  } catch (error) {
    console.error('Cancel trainer session error:', error);
    return res.status(500).json({ success: false, message: 'Unable to cancel session' });
  }
};

exports.cancelSessionOccurrence = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const schedule = await getOwnedSchedule(req, res, req.params.scheduleId);
    if (!schedule) return;
    const occurrence = await getOccurrencePayload(req, res, schedule, req.params.date);
    if (!occurrence) return;
    if (occurrence.existing) {
      const session = await TrainerSession.findOneAndUpdate(
        { ...occurrence.scope, status: 'Scheduled' },
        { $set: { status: 'Cancelled', completedAt: null } },
        { new: true }
      );
      if (!session) return res.status(409).json({ success: false, message: 'This occurrence was already updated' });
      return res.json({ success: true, session });
    }
    const timeZone = isValidTimeZone(schedule.timezone)
      ? schedule.timezone
      : isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
    const startAt = parseLocalDateTime(req.params.date, schedule.startTime, timeZone);
    const endAt = parseLocalDateTime(req.params.date, schedule.endTime, timeZone);
    if (!startAt || !endAt) return res.status(400).json({ success: false, message: 'Recurring occurrence time is invalid' });
    const session = new TrainerSession({
      ...occurrence.scope,
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      ownerId: req.owner._id,
      memberId: schedule.memberId,
      title: schedule.title,
      startAt,
      endAt,
      notes: schedule.notes || '',
      status: 'Cancelled',
      completedAt: null,
    });
    await session.save();
    return res.json({ success: true, session });
  } catch (error) {
    console.error('Cancel recurring trainer session error:', error);
    if (error?.code === 11000) return res.status(409).json({ success: false, message: 'This occurrence was already updated' });
    return res.status(500).json({ success: false, message: 'Unable to cancel session' });
  }
};

exports.updateSessionOccurrence = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const schedule = await getOwnedSchedule(req, res, req.params.scheduleId);
    if (!schedule) return;
    const sourceDate = req.params.date;
    if (!parseDateParts(sourceDate) || !scheduleMatchesDate(schedule, sourceDate)) {
      return res.status(400).json({ success: false, message: 'Date is not part of this recurring schedule' });
    }
    const timeZone = isValidTimeZone(schedule.timezone) ? schedule.timezone : DEFAULT_TIME_ZONE;
    const next = await validateOccurrenceEdit(req, res, schedule, sourceDate, req.body || {}, timeZone);
    if (!next) return;
    const scope = String(req.body?.scope || 'this');
    if (scope === 'future') {
      const repeat = req.body.repeat || schedule.repeat;
      const weekdays = Array.isArray(req.body.weekdays) ? [...new Set(req.body.weekdays.map(Number))] : schedule.weekdays;
      const endDate = req.body.endDate === undefined ? schedule.endDate : req.body.endDate;
      if (!['daily', 'weekly', 'custom'].includes(repeat)
        || weekdays.some(day => !Number.isInteger(day) || day < 0 || day > 6)
        || (repeat !== 'daily' && !weekdays.length)
        || (endDate && (!parseDateParts(endDate) || endDate < next.targetDate))) {
        return res.status(400).json({ success: false, message: 'Recurring schedule details are invalid' });
      }
      const newSchedule = await TrainerSessionSchedule.create({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        ownerId: req.owner._id,
        memberId: next.memberId,
        title: next.title,
        startDate: next.targetDate,
        endDate: endDate || '',
        startTime: next.startTime,
        endTime: next.endTime,
        repeat,
        weekdays: repeat === 'daily' ? [] : weekdays,
        timezone: timeZone,
        notes: next.notes,
        status: 'Active'
      });
      const priorEndDate = nextDateString(next.targetDate, -1);
      if (schedule.startDate >= next.targetDate) schedule.status = 'Deleted';
      else schedule.endDate = priorEndDate;
      await schedule.save();
      await TrainerSession.updateMany({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        ownerId: req.owner._id,
        scheduleId: schedule._id,
        occurrenceDate: { $gte: next.targetDate },
        status: 'Scheduled'
      }, { $set: { scheduleId: newSchedule._id, whatsAppOpenedAt: null } });
      return res.json({ success: true, schedule: newSchedule });
    }
    if (scope !== 'this') return res.status(400).json({ success: false, message: 'Choose whether to edit this session or the future schedule' });
    const occurrence = await getOccurrencePayload(req, res, schedule, sourceDate);
    if (!occurrence) return;
    const actualDay = dateString(getLocalDateParts(next.startAt, timeZone));
    const originalStartAt = parseLocalDateTime(sourceDate, schedule.startTime, timeZone);
    const originalEndAt = parseLocalDateTime(sourceDate, schedule.endTime, timeZone);
    const isRescheduled = actualDay !== sourceDate
      || !originalStartAt
      || !originalEndAt
      || next.startAt.getTime() !== originalStartAt.getTime()
      || next.endAt.getTime() !== originalEndAt.getTime();
    const session = occurrence.existing || new TrainerSession(occurrence.scope);
    Object.assign(session, {
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      ownerId: req.owner._id,
      scheduleId: schedule._id,
      occurrenceDate: sourceDate,
      memberId: next.memberId,
      title: next.title,
      startAt: next.startAt,
      endAt: next.endAt,
      notes: next.notes,
      status: 'Scheduled',
      completedAt: null,
      whatsAppOpenedAt: null,
      rescheduled: isRescheduled
    });
    await session.save();
    return res.json({ success: true, session });
  } catch (error) {
    console.error('Update recurring trainer session error:', error);
    if (error?.code === 11000) return res.status(409).json({ success: false, message: 'This occurrence was already updated' });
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
    await TrainerSession.updateMany({
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      ownerId: req.owner._id,
      scheduleId: schedule._id,
      startAt: { $gte: new Date() },
      status: 'Scheduled'
    }, { $set: { status: 'Paused' } });
    schedule.status = 'Paused';
    await schedule.save();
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
    await TrainerSession.updateMany({
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      ownerId: req.owner._id,
      scheduleId: schedule._id,
      status: 'Paused'
    }, { $set: { status: 'Scheduled' } });
    schedule.status = 'Active';
    await schedule.save();
    return res.json({ success: true, schedule });
  } catch (error) {
    console.error('Resume schedule error:', error);
    return res.status(500).json({ success: false, message: 'Unable to resume schedule' });
  }
};

exports.deleteSessionSchedule = async (req, res) => {
  let session;
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    if (!validId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid schedule ID' });
    session = await mongoose.startSession();
    let trashItem;
    await session.withTransaction(async () => {
      const schedule = await TrainerSessionSchedule.findOne({
        _id: req.params.id,
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        ownerId: req.owner._id,
        status: { $ne: 'Deleted' }
      }).session(session);
      if (!schedule) {
        const error = new Error('Schedule not found');
        error.status = 404;
        throw error;
      }
      const futureFilter = {
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        ownerId: req.owner._id,
        scheduleId: schedule._id,
        startAt: { $gte: new Date() },
        status: { $in: ['Scheduled', 'Paused'] }
      };
      const occurrences = await TrainerSession.find(futureFilter)
        .select('_id status')
        .session(session)
        .lean();
      const sessionRecordsExist = await TrainerSession.exists({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        ownerId: req.owner._id,
        scheduleId: schedule._id
      }).session(session);
      await TrainerSession.updateMany(futureFilter, { $set: { status: 'Cancelled' } }, { session });
      const previousStatus = schedule.status;
      schedule.status = 'Deleted';
      await schedule.save({ session });
      trashItem = await createTrashRecord({
        req,
        modelName: 'TrainerSessionSchedule',
        record: schedule,
        recordName: schedule.title,
        restoreMode: 'soft',
        restoreData: {
          status: previousStatus,
          occurrences: occurrences.map(occurrence => ({
            id: occurrence._id,
            status: occurrence.status
          }))
        },
        permanentDeleteAllowed: !sessionRecordsExist,
        permanentDeleteRestriction: sessionRecordsExist
          ? 'Schedules referenced by session history cannot be permanently deleted.'
          : '',
        session
      });
    });
    return res.json({
      success: true,
      message: 'Schedule moved to the Recycle Bin.',
      trashItemId: trashItem?._id
    });
  } catch (error) {
    console.error('Delete schedule error:', error);
    return res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : 'Unable to move schedule to the Recycle Bin'
    });
  } finally {
    if (session) await session.endSession();
  }
};

exports.deleteSession = async (req, res) => {
  let session;
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    if (!validId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid session ID' });
    session = await mongoose.startSession();
    let trashItem;
    await session.withTransaction(async () => {
      const current = await TrainerSession.findOne({
        _id: req.params.id,
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        ownerId: req.owner._id
      }).session(session);
      if (!current) {
        const error = new Error('Session not found');
        error.status = 404;
        throw error;
      }
      if (current.status === 'Completed') {
        const error = new Error('Completed session history cannot be deleted.');
        error.status = 409;
        throw error;
      }
      const recordName = current.title;
      const previousStatus = current.status;
      if (current.scheduleId) {
        current.status = 'Cancelled';
        await current.save({ session });
        trashItem = await createTrashRecord({
          req,
          modelName: 'TrainerSession',
          record: current,
          recordName,
          restoreMode: 'soft',
          restoreData: { status: previousStatus },
          permanentDeleteAllowed: false,
          permanentDeleteRestriction: 'Scheduled occurrences must retain their cancellation exception.',
          session
        });
      } else {
        const snapshot = current.toObject();
        await current.deleteOne({ session });
        trashItem = await createTrashRecord({
          req,
          modelName: 'TrainerSession',
          record: current,
          recordName,
          restoreMode: 'snapshot',
          snapshot,
          permanentDeleteAllowed: true,
          session
        });
      }
    });
    return res.json({
      success: true,
      message: 'Session moved to the Recycle Bin.',
      trashItemId: trashItem?._id
    });
  } catch (error) {
    console.error('Delete session error:', error);
    return res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : 'Unable to move session to the Recycle Bin'
    });
  } finally {
    if (session) await session.endSession();
  }
};

exports.listNotes = async (req, res) => {
  const business = await ensureNotesBusiness(req, res);
  if (!business) return;
  const search = String(req.query.search || '').trim().slice(0, 100);
  const page = Math.max(1, Math.min(100000, Number.parseInt(req.query.page, 10) || 1));
  const limit = Math.max(1, Math.min(50, Number.parseInt(req.query.limit, 10) || 20));
  const filter = { tenantId: req.tenantId, businessId: req.owner.businessId, ownerId: req.owner._id };
  if (search) {
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const expression = new RegExp(escaped, 'i');
    filter.$or = [{ title: expression }, { content: expression }];
  }
  const [notes, total] = await Promise.all([
    PersonalNote.find(filter)
      .select('_id title content createdAt updatedAt')
      .sort({ updatedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    PersonalNote.countDocuments(filter)
  ]);
  return res.json({
    success: true,
    notes,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit))
    }
  });
};

exports.createNote = async (req, res) => {
  const business = await ensureNotesBusiness(req, res);
  if (!business) return;
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const content = typeof req.body?.content === 'string' ? req.body.content : '';
  if (!title || title.length > 160) return res.status(400).json({ success: false, message: 'Title is required and must be 160 characters or fewer' });
  if (!content.trim() || content.length > 10000) return res.status(400).json({ success: false, message: 'Note content is required and must be 10,000 characters or fewer' });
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
  const business = await ensureNotesBusiness(req, res);
  if (!business) return;
  if (!validId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid note ID' });
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
    ? req.body
    : {};
  const hasTitle = Object.prototype.hasOwnProperty.call(body, 'title');
  const hasContent = Object.prototype.hasOwnProperty.call(body, 'content');
  if (!hasTitle && !hasContent) {
    return res.status(400).json({ success: false, message: 'Provide a note title or content to update' });
  }
  if (hasTitle && typeof body.title !== 'string') {
    return res.status(400).json({ success: false, message: 'Title must be text' });
  }
  if (hasContent && typeof body.content !== 'string') {
    return res.status(400).json({ success: false, message: 'Note content must be text' });
  }
  const title = hasTitle ? body.title.trim() : undefined;
  const content = hasContent ? body.content : undefined;
  if (hasTitle && (!title || title.length > 160)) {
    return res.status(400).json({ success: false, message: 'Title is required and must be 160 characters or fewer' });
  }
  if (hasContent && (!content.trim() || content.length > 10000)) {
    return res.status(400).json({ success: false, message: 'Note content is required and must be 10,000 characters or fewer' });
  }
  const note = await PersonalNote.findOne({
    _id: req.params.id,
    tenantId: req.tenantId,
    businessId: req.owner.businessId,
    ownerId: req.owner._id
  });
  if (!note) return res.status(404).json({ success: false, message: 'Note not found' });
  if (hasTitle) note.title = title;
  if (hasContent) note.content = content;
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
    let receivedMinor = 0;
    if (paymentOption === 'Full Payment') receivedMinor = feeMinor;
    if (paymentOption === 'Partial Payment') {
      receivedMinor = toMinorUnits(amountReceived);
      if (receivedMinor === null || receivedMinor <= 0 || receivedMinor > feeMinor) {
        return res.status(400).json({ success: false, message: 'Enter a valid partial payment not exceeding the agreed fee' });
      }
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
    const remainingMinor = feeMinor - receivedMinor;
    const due = await TrainerMonthlyDue.create({
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      trainerId: req.owner._id,
      memberId: member._id,
      packageId: pkg._id,
      billingMonth: start.month,
      billingYear: start.year,
      dueDate: pkg.endDate,
      agreedFeeMinor: feeMinor,
      confirmedPaidMinor: receivedMinor,
      remainingMinor,
      status: remainingMinor === 0 ? 'PAID' : receivedMinor > 0 ? 'PARTIALLY PAID' : 'UNPAID'
    });
    if (receivedMinor > 0) {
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
        allocations: [{
          dueId: due._id,
          billingMonth: due.billingMonth,
          billingYear: due.billingYear,
          amountMinor: receivedMinor,
          previousPaidMinor: 0,
          cumulativePaidMinor: receivedMinor,
          remainingBalanceMinor: remainingMinor
        }],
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
    }).populate('memberId', 'fullName phone gender legacyMemberId')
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
          gender: due.memberId.gender,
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
  const business = await ensureNotesBusiness(req, res);
  if (!business) return;
  if (!validId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid note ID' });
  const session = await mongoose.startSession();
  try {
    let trashItem;
    await session.withTransaction(async () => {
      const note = await PersonalNote.findOne({
        _id: req.params.id,
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        ownerId: req.owner._id
      }).session(session);
      if (!note) {
        const error = new Error('Note not found');
        error.status = 404;
        throw error;
      }
      const snapshot = note.toObject();
      await note.deleteOne({ session });
      trashItem = await createTrashRecord({
        req,
        modelName: 'PersonalNote',
        record: note,
        recordName: note.title,
        restoreMode: 'snapshot',
        snapshot,
        permanentDeleteAllowed: true,
        reason: req.body?.reason,
        session
      });
    });
    return res.json({
      success: true,
      message: 'Note moved to the Recycle Bin.',
      trashItemId: trashItem?._id
    });
  } catch (error) {
    console.error('Delete personal note error:', error);
    return res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : 'Unable to move note to the Recycle Bin'
    });
  } finally {
    await session.endSession();
  }
};

const hashPublicToken = token => crypto.createHash('sha256').update(String(token)).digest('hex');
const logFeedbackError = (action, error) => {
  const details = { errorName: error?.name || 'Error' };
  if (error?.code !== undefined) details.errorCode = error.code;
  const statusCode = error?.statusCode || error?.status;
  if (Number.isInteger(statusCode)) details.statusCode = statusCode;
  console.error(action, details);
};
const makePTReceiptNumber = () => `SS-PT-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
const isValidPublicFeedbackToken = token => /^[A-Za-z0-9_-]{32,128}$/.test(token);
const sanitizeFeedbackValue = value =>
  String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
const makePublicFeedbackUrl = (token, businessType) => {
  const route = businessType === 'Personal Trainer' ? 'public/trainer-feedback' : 'public/feedback';
  return `${config.frontendUrl.replace(/\/$/, '')}/${route}/${encodeURIComponent(token)}`;
};

const loadPublicFeedbackTarget = async token => {
  const tokenHash = hashPublicToken(token);
  const link = await TrainerFeedbackLink.findOne({ tokenHash }).lean();
  const now = new Date();
  if (link) {
    if (!link.active || link.revokedAt || !link.expiresAt) {
      return { kind: 'unavailable' };
    }
    if (new Date(link.expiresAt) <= now) {
      return { kind: 'expired' };
    }
    if (link.usedAt) return { kind: 'used' };
    const [business, member] = await Promise.all([
      Business.findOne({
        _id: link.businessId,
        tenantId: link.tenantId
      }).select('businessName').lean(),
      Member.findOne({
        _id: link.memberId,
        tenantId: link.tenantId,
        businessId: link.businessId,
        deletedAt: null
      }).select('_id').lean()
    ]);
    return business && member
      ? { kind: 'member', link, business, member }
      : { kind: 'unavailable' };
  }

  const settings = await FeedbackSettings.findOne({ tokenHash })
    .select('tenantId businessId scopeType scopeId createdBy active')
    .lean();
  if (!settings) return { kind: 'unavailable' };
  if (settings.active === false) return { kind: 'disabled' };
  const business = await Business.findOne({
    _id: settings.businessId,
    tenantId: settings.tenantId
  }).select('businessName businessType').lean();
  if (!business) return { kind: 'unavailable' };
  const scopeType = settings.scopeType ||
    (business.businessType === 'Personal Trainer' ? 'trainer' : 'business');
  if ((business.businessType === 'Personal Trainer') !== (scopeType === 'trainer')) {
    return { kind: 'unavailable' };
  }
  return { kind: 'business', settings: { ...settings, scopeType }, business };
};

exports.getFeedbackSettings = async (req, res) => {
  try {
    const business = await ensureFeedbackBusiness(req, res);
    if (!business) return;
    const scopeType = business.businessType === 'Personal Trainer' ? 'trainer' : 'business';
    const scopeId = scopeType === 'trainer' ? req.owner._id : req.owner.businessId;
    const filter = {
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      scopeType,
      scopeId
    };
    let settings = await FeedbackSettings.findOne(filter).select('+publicToken').lean();
    if (!settings) {
      const legacySettings = await FeedbackSettings.findOne({
        tenantId: req.tenantId,
        businessId: req.owner.businessId,
        createdBy: req.owner._id,
        $or: [
          { scopeType: { $exists: false } },
          { scopeId: { $exists: false } }
        ]
      }).select('+publicToken').lean();
      if (legacySettings) {
        try {
          settings = await FeedbackSettings.findOneAndUpdate({
            _id: legacySettings._id,
            tenantId: req.tenantId,
            businessId: req.owner.businessId,
            createdBy: req.owner._id,
            $or: [
              { scopeType: { $exists: false } },
              { scopeId: { $exists: false } }
            ]
          }, {
            $set: { scopeType, scopeId }
          }, {
            new: true,
            runValidators: true
          }).select('+publicToken').lean();
        } catch (error) {
          if (error.code !== 11000) throw error;
          settings = await FeedbackSettings.findOne(filter).select('+publicToken').lean();
        }
      }
    }
    if (!settings) {
      const token = crypto.randomBytes(24).toString('base64url');
      try {
        settings = await FeedbackSettings.findOneAndUpdate(filter, {
          $setOnInsert: {
            tokenHash: hashPublicToken(token),
            publicToken: token,
            active: true,
            createdBy: req.owner._id
          }
        }, { new: true, upsert: true, setDefaultsOnInsert: true })
          .select('+publicToken')
          .lean();
      } catch (error) {
        if (error.code !== 11000) throw error;
        settings = await FeedbackSettings.findOne(filter).select('+publicToken').lean();
        if (!settings) {
          console.error('Get feedback settings duplicate-key recovery failed', {
            errorName: error.name,
            errorCode: error.code,
            index: error.keyPattern || null
          });
          throw error;
        }
      }
    }
    if (!settings) {
      return res.status(503).json({
        success: false,
        code: 'FEEDBACK_SETTINGS_UNAVAILABLE',
        message: 'Feedback settings could not be initialized. Please try again.'
      });
    }
    const publicToken = settings.publicToken || null;
    const url = publicToken ? makePublicFeedbackUrl(publicToken, business.businessType) : null;
    return res.json({
      success: true,
      feedbackUrl: url,
      tokenReady: Boolean(url),
      active: settings.active !== false
    });
  } catch (error) {
    logFeedbackError('Get feedback settings error', error);
    return res.status(500).json({ success: false, message: 'Unable to load feedback settings' });
  }
};

exports.updateFeedbackSettings = async (req, res) => {
  try {
    const business = await ensureFeedbackBusiness(req, res);
    if (!business) return;
    if (typeof req.body?.active !== 'boolean') {
      return res.status(400).json({ success: false, message: 'Feedback collection status must be enabled or disabled' });
    }
    const scopeType = business.businessType === 'Personal Trainer' ? 'trainer' : 'business';
    const scopeId = scopeType === 'trainer' ? req.owner._id : req.owner.businessId;
    const settings = await FeedbackSettings.findOneAndUpdate({
      tenantId: req.tenantId,
      businessId: req.owner.businessId,
      scopeType,
      scopeId
    }, {
      $set: { active: req.body.active }
    }, { new: true }).lean();
    if (!settings) {
      return res.status(404).json({ success: false, message: 'Feedback settings were not found' });
    }
    return res.json({
      success: true,
      active: settings.active !== false
    });
  } catch (error) {
    logFeedbackError('Update feedback settings error', error);
    return res.status(500).json({ success: false, message: 'Unable to update feedback settings' });
  }
};

exports.listFeedback = async (req, res) => {
  try {
    const business = await ensureFeedbackBusiness(req, res);
    if (!business) return;
    const search = String(req.query.search || '').trim().slice(0, 100);
    const page = Math.max(1, Math.min(100000, Number.parseInt(req.query.page, 10) || 1));
    const limit = Math.max(1, Math.min(50, Number.parseInt(req.query.limit, 10) || 20));
    const scopeFilter = {
      tenantId: req.tenantId,
      businessId: req.owner.businessId
    };
    if (business.businessType === 'Personal Trainer') scopeFilter.trainerId = req.owner._id;
    const filter = { ...scopeFilter };
    const rating = String(req.query.rating || 'all');
    if (rating !== 'all') {
      if (!/^[1-5]$/.test(rating)) {
        return res.status(400).json({ success: false, message: 'Rating filter must be between 1 and 5' });
      }
      filter.rating = Number(rating);
    }
    if (search) {
      const safe = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.clientName = { $regex: safe, $options: 'i' };
    }
    const sortOrder = String(req.query.sort || 'newest');
    const sortOptions = {
      newest: { createdAt: -1, _id: -1 },
      oldest: { createdAt: 1, _id: 1 },
      highest: { rating: -1, createdAt: -1, _id: -1 },
      lowest: { rating: 1, createdAt: -1, _id: -1 }
    };
    if (!sortOptions[sortOrder]) {
      return res.status(400).json({ success: false, message: 'Unsupported feedback sort order' });
    }
    const [feedback, total, aggregates] = await Promise.all([
      Feedback.find(filter)
        .select('_id clientName phone rating serviceRating trainerRating message suggestions createdAt updatedAt')
        .sort(sortOptions[sortOrder])
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Feedback.countDocuments(filter),
      Feedback.aggregate([
        { $match: scopeFilter },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            averageRating: { $avg: '$rating' },
            oneStar: { $sum: { $cond: [{ $eq: ['$rating', 1] }, 1, 0] } },
            twoStar: { $sum: { $cond: [{ $eq: ['$rating', 2] }, 1, 0] } },
            threeStar: { $sum: { $cond: [{ $eq: ['$rating', 3] }, 1, 0] } },
            fourStar: { $sum: { $cond: [{ $eq: ['$rating', 4] }, 1, 0] } },
            fiveStar: { $sum: { $cond: [{ $eq: ['$rating', 5] }, 1, 0] } }
          }
        }
      ])
    ]);
    const aggregate = aggregates[0] || {};
    return res.json({
      success: true,
      feedback,
      total,
      summary: {
        total: aggregate.total || 0,
        averageRating: aggregate.averageRating
          ? Number(aggregate.averageRating.toFixed(1))
          : 0,
        ratingCounts: {
          1: aggregate.oneStar || 0,
          2: aggregate.twoStar || 0,
          3: aggregate.threeStar || 0,
          4: aggregate.fourStar || 0,
          5: aggregate.fiveStar || 0
        }
      },
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit))
      }
    });
  } catch (error) {
    logFeedbackError('List feedback error', error);
    return res.status(500).json({ success: false, message: 'Unable to load feedback' });
  }
};

exports.deleteFeedback = async (req, res) => {
  let session;
  try {
    const business = await ensureFeedbackBusiness(req, res);
    if (!business) return;
    if (!validId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid feedback ID' });
    session = await mongoose.startSession();
    let trashItem;
    await session.withTransaction(async () => {
      const filter = {
        _id: req.params.id,
        tenantId: req.tenantId,
        businessId: req.owner.businessId
      };
      if (business.businessType === 'Personal Trainer') filter.trainerId = req.owner._id;
      const feedback = await Feedback.findOne(filter).session(session);
      if (!feedback) {
        const error = new Error('Feedback not found');
        error.status = 404;
        throw error;
      }
      const snapshot = feedback.toObject();
      await feedback.deleteOne({ session });
      trashItem = await createTrashRecord({
        req,
        modelName: 'Feedback',
        record: feedback,
        recordName: feedback.clientName,
        restoreMode: 'snapshot',
        snapshot,
        permanentDeleteAllowed: true,
        reason: req.body?.reason,
        session
      });
    });
    return res.json({
      success: true,
      message: 'Feedback deleted successfully.',
      trashItemId: trashItem?._id
    });
  } catch (error) {
    logFeedbackError('Delete feedback error', error);
    return res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : 'Unable to move feedback to the Recycle Bin'
    });
  } finally {
    if (session) await session.endSession();
  }
};

exports.getPublicFeedbackForm = async (req, res) => {
  try {
    const token = String(req.params.token || '').trim();
    if (!isValidPublicFeedbackToken(token)) {
      return res.status(404).json({
        success: false,
        code: 'FEEDBACK_LINK_INVALID',
        message: 'This feedback link is invalid or unavailable.'
      });
    }
    const target = await loadPublicFeedbackTarget(token);
    if (target.kind === 'expired') {
      return res.status(410).json({
        success: false,
        code: 'FEEDBACK_LINK_EXPIRED',
        message: 'This feedback link has expired. Please contact your trainer.'
      });
    }
    if (target.kind === 'used') {
      return res.status(409).json({
        success: false,
        code: 'FEEDBACK_LINK_USED',
        message: 'This feedback link has already been used.'
      });
    }
    if (target.kind === 'disabled') {
      return res.status(410).json({
        success: false,
        code: 'FEEDBACK_LINK_DISABLED',
        message: 'Feedback collection is currently disabled for this account.'
      });
    }
    if (target.kind !== 'business' && target.kind !== 'member') {
      return res.status(404).json({
        success: false,
        code: 'FEEDBACK_LINK_INVALID',
        message: 'This feedback link is invalid or unavailable.'
      });
    }
    return res.json({
      success: true,
      businessName: target.business.businessName || 'Fitness business',
      clientName: ''
    });
  } catch (error) {
    logFeedbackError('Get public PT feedback form error', error);
    return res.status(500).json({ success: false, message: 'Unable to load feedback form' });
  }
};

exports.submitPublicFeedback = async (req, res) => {
  let session;
  try {
    const token = String(req.params.token || '').trim();
    if (!isValidPublicFeedbackToken(token)) {
      return res.status(404).json({
        success: false,
        code: 'FEEDBACK_LINK_INVALID',
        message: 'This feedback link is invalid or unavailable.'
      });
    }
    const target = await loadPublicFeedbackTarget(token);
    if (target.kind === 'expired') {
      return res.status(410).json({
        success: false,
        code: 'FEEDBACK_LINK_EXPIRED',
        message: 'This feedback link has expired. Please contact your trainer.'
      });
    }
    if (target.kind === 'used') {
      return res.status(409).json({
        success: false,
        code: 'FEEDBACK_LINK_USED',
        message: 'This feedback link has already been used.'
      });
    }
    if (target.kind === 'disabled') {
      return res.status(410).json({
        success: false,
        code: 'FEEDBACK_LINK_DISABLED',
        message: 'Feedback collection is currently disabled for this account.'
      });
    }
    if (target.kind !== 'business' && target.kind !== 'member') {
      return res.status(404).json({
        success: false,
        code: 'FEEDBACK_LINK_INVALID',
        message: 'This feedback link is invalid or unavailable.'
      });
    }
    const textFields = ['clientName', 'phone', 'message', 'suggestions', 'website'];
    if (textFields.some(field => req.body?.[field] != null && typeof req.body[field] !== 'string')) {
      return res.status(400).json({ success: false, message: 'Feedback fields must be text' });
    }
    if (sanitizeFeedbackValue(req.body?.website)) {
      return res.status(400).json({
        success: false,
        code: 'FEEDBACK_SPAM_REJECTED',
        message: 'Unable to submit feedback. Please try again.'
      });
    }
    const submittedName = sanitizeFeedbackValue(req.body?.clientName).replace(/[<>]/g, '');
    const submittedPhone = sanitizeFeedbackValue(req.body?.phone);
    const rating = Number(req.body?.rating);
    const message = sanitizeFeedbackValue(req.body?.message).replace(/[<>]/g, '');
    const suggestions = sanitizeFeedbackValue(req.body?.suggestions).replace(/[<>]/g, '');
    const optionalRating = value => {
      if (value == null || value === '') return null;
      const parsed = Number(value);
      return Number.isInteger(parsed) && parsed >= 1 && parsed <= 5 ? parsed : false;
    };
    const serviceRating = optionalRating(req.body?.serviceRating);
    const trainerRating = optionalRating(req.body?.trainerRating);
    if (!submittedName || submittedName.length > 120) {
      return res.status(400).json({ success: false, message: 'Enter a valid client name' });
    }
    if (submittedPhone.length > 30 || !/^[+\d().\-\s]*$/.test(submittedPhone)) {
      return res.status(400).json({ success: false, message: 'Enter a valid phone number' });
    }
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return res.status(400).json({ success: false, message: 'Select a rating from 1 to 5' });
    if (!message || message.length > 3000) return res.status(400).json({ success: false, message: 'Enter feedback between 1 and 3000 characters' });
    if (suggestions.length > 2000) return res.status(400).json({ success: false, message: 'Suggestions must be 2000 characters or fewer' });
    if (serviceRating === false || trainerRating === false) {
      return res.status(400).json({ success: false, message: 'Optional ratings must be between 1 and 5' });
    }
    const linkedMember = target.kind === 'member' ? target.member : null;
    const settings = target.kind === 'business' ? target.settings : null;
    const feedback = {
      tenantId: target.kind === 'member' ? target.link.tenantId : settings.tenantId,
      businessId: target.kind === 'member' ? target.link.businessId : settings.businessId,
      trainerId: target.kind === 'member'
        ? target.link.trainerId
        : settings.scopeType === 'trainer'
          ? settings.scopeId || settings.createdBy
          : null,
      memberId: linkedMember?._id || null,
      clientName: submittedName,
      phone: submittedPhone,
      rating,
      serviceRating: serviceRating || undefined,
      trainerRating: trainerRating || undefined,
      message,
      suggestions,
      sourceIpHash: req.ip ? hashPublicToken(req.ip) : ''
    };

    if (target.kind === 'member') {
      const submittedAt = new Date();
      session = await mongoose.startSession();
      await session.withTransaction(async () => {
        const claimed = await TrainerFeedbackLink.findOneAndUpdate({
          _id: target.link._id,
          tenantId: target.link.tenantId,
          businessId: target.link.businessId,
          active: true,
          revokedAt: null,
          usedAt: null,
          expiresAt: { $gt: submittedAt }
        }, {
          $set: { usedAt: submittedAt }
        }, { new: true, session });
        if (!claimed) {
          const error = new Error('This feedback link has already been used or revoked');
          error.statusCode = 409;
          throw error;
        }
        await Feedback.create([{
          ...feedback,
          tokenId: target.link._id
        }], { session });
      });
    } else {
      await Feedback.create(feedback);
    }
    return res.status(201).json({
      success: true,
      message: 'Thank you! Your feedback has been submitted successfully.'
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.statusCode === 409 ? 'FEEDBACK_LINK_USED' : undefined,
        message: error.message
      });
    }
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        code: 'FEEDBACK_LINK_USED',
        message: 'This feedback link has already been used.'
      });
    }
    logFeedbackError('Submit public feedback error', error);
    return res.status(500).json({ success: false, message: 'Unable to submit feedback' });
  } finally {
    if (session) await session.endSession();
  }
};

const getPersonalTrainerPendingDueSummary = async (tenantId, businessId, now, timeZone) => {
  const today = dateString(getLocalDateParts(now, timeZone));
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
        dueTodayCount: {
          $sum: {
            $cond: [
              {
                $and: [
                  { $ne: ['$dueDate', null] },
                  {
                    $eq: [
                      { $dateToString: { format: '%Y-%m-%d', date: '$dueDate', timezone: timeZone } },
                      today
                    ]
                  },
                  { $ne: ['$status', 'PAID'] }
                ]
              },
              1,
              0
            ]
          }
        },
        overdueCount: {
          $sum: {
            $cond: [
              {
                $and: [
                  { $ne: ['$dueDate', null] },
                  {
                    $lt: [
                      {
                        $dateToString: {
                          format: '%Y-%m-%d',
                          date: '$dueDate',
                          timezone: timeZone
                        }
                      },
                      today
                    ]
                  },
                  { $ne: ['$status', 'PAID'] }
                ]
              },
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
        dueTodayCount: { $sum: '$dueTodayCount' },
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
    dueTodayCount: totals?.dueTodayCount || 0,
    overdueCount: totals?.overdueCount || 0,
    memberCount: totals?.memberCount || 0
  };
};

exports.getPersonalTrainerPendingDueSummary = async (req, res) => {
  try {
    const business = await ensurePersonalTrainer(req, res);
    if (!business) return;
    const timeZone = isValidTimeZone(business.timeZone) ? business.timeZone : DEFAULT_TIME_ZONE;
    const summary = await getPersonalTrainerPendingDueSummary(
      req.tenantId,
      req.owner.businessId,
      new Date(),
      timeZone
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
    const todayParts = getLocalDateParts(now, timeZone);
    const todayDate = localDateTimeToUtc({
      year: todayParts.year,
      month: todayParts.month,
      day: todayParts.day
    }, timeZone);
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
    const filterOverdue = statusFilter === 'OVERDUE'
      || String(req.query.overdue).toLowerCase() === 'true';
    if (statusFilter === 'OVERDUE') {
      filter.status = { $in: ['UNPAID', 'PARTIALLY PAID'] };
    } else if (statusFilter) {
      filter.status = statusFilter;
    }
    if (String(req.query.overdue).toLowerCase() === 'true') {
      filter.status = { $in: ['UNPAID', 'PARTIALLY PAID'] };
    }
    if (filterOverdue) filter.dueDate = { $lt: todayDate };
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
      ? getPersonalTrainerPendingDueSummary(req.tenantId, req.owner.businessId, now, timeZone)
      : Promise.resolve(null);
    const [rows, total, summary] = await Promise.all([
      TrainerMonthlyDue.find(filter)
        .select('_id memberId packageId billingMonth billingYear dueDate agreedFeeMinor confirmedPaidMinor remainingMinor status')
        .populate('memberId', 'fullName phone gender legacyMemberId')
        .populate('packageId', 'packageName packageType endDate')
        .sort({ dueDate: 1, billingYear: 1, billingMonth: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      TrainerMonthlyDue.countDocuments(filter),
      summaryRequest
    ]);
    const duesWithDisplayStatus = rows.map(due => {
      const trainingPlan = due.packageId && typeof due.packageId === 'object'
        ? due.packageId
        : null;
      const dueDate = due.dueDate || null;
      const { packageId, ...dueData } = due;
      const overdue = due.status !== 'PAID' && isDueDateOverdue(dueDate, now, timeZone);
      return {
        ...dueData,
        dueDate,
        packageName: trainingPlan?.packageName || null,
        packageType: trainingPlan?.packageType || null,
        packageExpiryDate: trainingPlan?.endDate || null,
        status: due.status === 'PAID'
          ? 'PAID'
          : overdue
            ? 'OVERDUE'
            : due.status === 'OVERDUE'
              ? (Number(due.confirmedPaidMinor) > 0 ? 'PARTIALLY PAID' : 'UNPAID')
              : due.status
      };
    });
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
