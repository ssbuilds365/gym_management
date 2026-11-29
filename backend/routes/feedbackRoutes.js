const express = require('express');
const {
  getPublicFeedbackForm,
  submitPublicFeedback
} = require('../controllers/personalTrainerController');

const router = express.Router();

router.get('/:token', getPublicFeedbackForm);
router.post('/:token', submitPublicFeedback);

module.exports = router;
