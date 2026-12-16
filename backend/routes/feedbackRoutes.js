const express = require('express');
const { rateLimit } = require('express-rate-limit');
const {
  getPublicFeedbackForm,
  submitPublicFeedback
} = require('../controllers/personalTrainerController');

const router = express.Router();
const publicFeedbackLookupLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: 'FEEDBACK_RATE_LIMITED',
    message: 'Too many feedback form requests. Please try again later.'
  }
});
const publicFeedbackSubmissionLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many feedback submissions. Please try again later.' }
});

router.get('/:token', publicFeedbackLookupLimit, getPublicFeedbackForm);
router.post('/:token', publicFeedbackSubmissionLimit, submitPublicFeedback);

module.exports = router;
