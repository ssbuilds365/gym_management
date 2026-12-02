const { randomUUID } = require('node:crypto');
const {
  smtpErrorDetails,
  verifySmtpConnection
} = require('../services/passwordResetEmail');

const requestId = randomUUID();

verifySmtpConnection()
  .then(() => {
    console.info('[FORGOT_PASSWORD] SMTP connection and authentication verified', {
      requestId
    });
  })
  .catch(error => {
    console.error('[FORGOT_PASSWORD] SMTP verification failed', {
      requestId,
      ...smtpErrorDetails(error)
    });
    process.exitCode = 1;
  });
