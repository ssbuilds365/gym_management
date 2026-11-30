const express = require('express');
const { protectOwner } = require('../middleware/authMiddleware');
const {
  getDashboard,
  listSessions,
  createSession,
  updateSession,
  deleteSession,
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
  getPTReportOverview,
  searchPTMembersForAttendance,
  getPTMemberAttendanceReport,
  getPTBirthdays,
  generatePersonalTrainerMonthlyDues,
  getPersonalTrainerPendingDueSummary,
  listPersonalTrainerPendingDues,
  collectPersonalTrainerDuePayment
} = require('../controllers/personalTrainerController');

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
router.get('/feedback/settings', getFeedbackSettings);
router.post('/feedback/regenerate', regenerateFeedbackToken);
router.get('/feedback', listFeedback);
router.delete('/feedback/:id', deleteFeedback);
router.get('/members/:memberId/history', getMemberPlanHistory);
router.post('/members/:memberId/renew', renewMemberPlan);
router.get('/payments/overview', getPTPaymentOverview);
router.get('/payments/eligible-members', getPTEligibleMembers);
router.get('/payments/:paymentId/receipt', getPTPaymentReceipt);
router.get('/reports', getPTReportOverview);
router.post('/dues/generate', generatePersonalTrainerMonthlyDues);
router.get('/dues/pending/summary', getPersonalTrainerPendingDueSummary);
router.get('/dues/pending', listPersonalTrainerPendingDues);
router.post('/dues/collect', collectPersonalTrainerDuePayment);
router.get('/sessions', listSessions);
router.post('/sessions', createSession);
router.put('/sessions/:id', updateSession);
router.delete('/sessions/:id', deleteSession);
router.post('/schedules/:id/pause', pauseSessionSchedule);
router.post('/schedules/:id/resume', resumeSessionSchedule);
router.delete('/schedules/:id', deleteSessionSchedule);
router.get('/notes', listNotes);
router.post('/notes', createNote);
router.put('/notes/:id', updateNote);
router.delete('/notes/:id', deleteNote);

module.exports = router;
