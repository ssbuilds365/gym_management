const express = require('express');
const { protectOwner } = require('../middleware/authMiddleware');
const {
  getDashboard,
  listSessions,
  listSessionHistory,
  listDueSessionReminders,
  listSessionReminderHistory,
  markSessionReminderOpened,
  createSession,
  updateSession,
  deleteSession,
  completeSession,
  cancelSession,
  completeSessionOccurrence,
  cancelSessionOccurrence,
  updateSessionOccurrence,
  listNotes,
  createNote,
  updateNote,
  deleteNote,
  getDashboardSummary,
  getDashboardAttendanceSummary,
  getDashboardFinancials,
  getDashboardSessions,
  getDashboardExpiringPlans,
  getFeedbackSettings,
  regenerateFeedbackToken,
  createMemberFeedbackLink,
  listFeedback,
  deleteFeedback,
  pauseSessionSchedule,
  resumeSessionSchedule,
  deleteSessionSchedule,
  getMemberPlanHistory,
  renewMemberPlan,
  getPTPaymentOverview,
  getPTEligibleMembers,
  getPTPaymentReceipt,
  searchPTMembersForAttendance,
  getPTMemberAttendanceReport,
  getPTBirthdays,
  getPTBiometricStatus,
  getPTBiometricStatuses,
  getPTBiometricManagement,
  registerPTFace,
  removePTFace,
  ptFaceAttendance,
  generatePersonalTrainerMonthlyDues,
  getPersonalTrainerPendingDueSummary,
  listPersonalTrainerPendingDues,
  collectPersonalTrainerDuePayment
} = require('../controllers/personalTrainerController');
const {
  getPTReportOverview,
  getPTReportDetails
} = require('../controllers/personalTrainerReportController');

const router = express.Router();
router.use(protectOwner);

router.get('/dashboard', getDashboard);
router.get('/dashboard/summary', getDashboardSummary);
router.get('/dashboard/attendance-summary', getDashboardAttendanceSummary);
router.get('/dashboard/financials', getDashboardFinancials);
router.get('/dashboard/sessions', getDashboardSessions);
router.get('/dashboard/expiring-plans', getDashboardExpiringPlans);
router.get('/dashboard/birthdays', getPTBirthdays);
router.get('/attendance/search', searchPTMembersForAttendance);
router.get('/attendance/report', getPTMemberAttendanceReport);
router.get('/biometric/status', getPTBiometricStatuses);
router.get('/biometric/status/:memberId', getPTBiometricStatus);
router.get('/biometric/management', getPTBiometricManagement);
router.post('/biometric/members/:memberId/face', registerPTFace);
router.delete('/biometric/members/:memberId/face', removePTFace);
router.post('/biometric/face/:action', ptFaceAttendance);
router.get('/feedback/settings', getFeedbackSettings);
router.post('/feedback/regenerate', regenerateFeedbackToken);
router.post('/feedback/members/:memberId/link', createMemberFeedbackLink);
router.get('/feedback', listFeedback);
router.delete('/feedback/:id', deleteFeedback);
router.get('/members/:memberId/history', getMemberPlanHistory);
router.post('/members/:memberId/renew', renewMemberPlan);
router.get('/payments/overview', getPTPaymentOverview);
router.get('/payments/eligible-members', getPTEligibleMembers);
router.get('/payments/:paymentId/receipt', getPTPaymentReceipt);
router.get('/reports', getPTReportOverview);
router.get('/reports/details', getPTReportDetails);
router.post('/dues/generate', generatePersonalTrainerMonthlyDues);
router.get('/dues/pending/summary', getPersonalTrainerPendingDueSummary);
router.get('/dues/pending', listPersonalTrainerPendingDues);
router.post('/dues/collect', collectPersonalTrainerDuePayment);
router.get('/sessions', listSessions);
router.get('/sessions/reminders', listDueSessionReminders);
router.get('/sessions/reminders/history', listSessionReminderHistory);
router.post('/sessions/reminders/opened', markSessionReminderOpened);
router.get('/sessions/history', listSessionHistory);
router.post('/sessions', createSession);
router.post('/sessions/:id/complete', completeSession);
router.post('/sessions/:id/cancel', cancelSession);
router.put('/sessions/:id', updateSession);
router.delete('/sessions/:id', deleteSession);
router.post('/sessions/schedules/:scheduleId/occurrences/:date/complete', completeSessionOccurrence);
router.post('/sessions/schedules/:scheduleId/occurrences/:date/cancel', cancelSessionOccurrence);
router.put('/sessions/schedules/:scheduleId/occurrences/:date', updateSessionOccurrence);
router.post('/schedules/:id/pause', pauseSessionSchedule);
router.post('/schedules/:id/resume', resumeSessionSchedule);
router.delete('/schedules/:id', deleteSessionSchedule);
router.get('/notes', listNotes);
router.post('/notes', createNote);
router.put('/notes/:id', updateNote);
router.delete('/notes/:id', deleteNote);

module.exports = router;
