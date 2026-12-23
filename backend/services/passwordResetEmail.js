const nodemailer = require('nodemailer');
const config = require('../config/env');

const isSmtpConfigured = smtp =>
  Boolean(
    smtp &&
    typeof smtp.host === 'string' && smtp.host.trim() &&
    [465, 587].includes(smtp.port) &&
    typeof smtp.user === 'string' && smtp.user.trim() &&
    typeof smtp.pass === 'string' && smtp.pass &&
    typeof smtp.from === 'string' && smtp.from.trim()
  );

const createSmtpTransport = (smtp, createTransport = nodemailer.createTransport) =>
  createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.port === 465,
    requireTLS: smtp.port === 587,
    tls: { minVersion: 'TLSv1.2' },
    auth: { user: smtp.user, pass: smtp.pass }
  });

const smtpErrorDetails = error => {
  const code = typeof error?.code === 'string' && /^[A-Z0-9_]+$/.test(error.code)
    ? error.code
    : null;
  const responseCode = Number.isInteger(error?.responseCode) ? error.responseCode : null;
  const category = code === 'EAUTH' || [534, 535].includes(responseCode)
    ? 'authentication'
    : code === 'SMTP_RECIPIENT_NOT_ACCEPTED'
      ? 'recipient_rejected'
      : ['ECONNECTION', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND',
        'ESOCKET', 'ETIMEDOUT', 'EAI_AGAIN'].includes(code)
        ? 'connection'
        : 'delivery';
  return {
    category,
    errorName: typeof error?.name === 'string' ? error.name : 'Error',
    errorCode: code,
    responseCode
  };
};

const escapeHtml = value => String(value).replace(/[&<>"']/g, character => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
})[character]);

const createPasswordResetEmail = ({ resetUrl, ownerName = 'there' }) => {
  const safeName = escapeHtml(ownerName);
  const safeUrl = escapeHtml(resetUrl);
  return {
    subject: 'Reset Your SS Fitness Manager Password',
    text: `Hello ${ownerName},\n\nWe received a request to reset your SS Fitness Manager account password.\n\nClick the link below to securely reset your password:\n${resetUrl}\n\nThis link is valid for 30 minutes and can only be used once.\n\nIf you did not request a password reset, you can safely ignore this email.\n\nSS Fitness Manager\nSS Builds365`,
    html: `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#f4f5f8;font-family:Arial,sans-serif;color:#202124">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
      <tr><td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border-radius:16px;overflow:hidden">
          <tr><td style="padding:28px;background:#e5242a;color:#fff;text-align:center">
            <div style="font-size:22px;font-weight:800;letter-spacing:1px">SS FITNESS</div>
            <div style="font-size:12px;letter-spacing:3px;margin-top:4px">MANAGER</div>
          </td></tr>
          <tr><td style="padding:32px">
            <h1 style="font-size:23px;margin:0 0 16px">Reset your password</h1>
            <p style="font-size:15px;line-height:1.6">Hello ${safeName}, we received a request to reset your SS Fitness Manager password.</p>
            <p style="margin:26px 0;text-align:center">
              <a href="${safeUrl}" style="display:inline-block;padding:14px 24px;border-radius:8px;background:#e5242a;color:#fff;text-decoration:none;font-weight:700">Reset Password</a>
            </p>
            <p style="font-size:13px;line-height:1.6;color:#555">This secure link is valid for <strong>30 minutes</strong> and can only be used once.</p>
            <p style="font-size:13px;line-height:1.6;color:#555">If you did not request this reset, ignore this email. Your password will not change.</p>
            <p style="font-size:12px;line-height:1.5;color:#777;word-break:break-all">If the button does not work, copy this link into your browser:<br><a href="${safeUrl}" style="color:#b51f25">${safeUrl}</a></p>
          </td></tr>
          <tr><td style="padding:16px 28px;background:#f8f8fa;color:#888;font-size:11px;text-align:center">SS Fitness Manager · SS Builds365</td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`
  };
};

const sendPasswordResetEmail = async ({
  email,
  ownerName,
  resetUrl,
  requestId,
  smtp = config.smtp,
  createTransport = nodemailer.createTransport
}) => {
  if (!isSmtpConfigured(smtp)) {
    const error = new Error('SMTP_NOT_CONFIGURED');
    error.code = 'SMTP_NOT_CONFIGURED';
    throw error;
  }
  let transport;
  try {
    transport = createSmtpTransport(smtp, createTransport);
  } catch (error) {
    console.error('[FORGOT_PASSWORD] SMTP transporter initialization failed', {
      requestId,
      ...smtpErrorDetails(error)
    });
    throw error;
  }
  console.info('[FORGOT_PASSWORD] SMTP transporter initialized', { requestId });
  const message = createPasswordResetEmail({ resetUrl, ownerName });
  try {
    console.info('[FORGOT_PASSWORD] sendMail called', { requestId });
    const info = await transport.sendMail({
      from: smtp.from,
      to: email,
      subject: message.subject,
      text: message.text,
      html: message.html
    });
    const accepted = Array.isArray(info?.accepted) && info.accepted.some(
      recipient => String(recipient).toLowerCase() === email.toLowerCase()
    );
    if (!accepted) {
      const error = new Error('SMTP_RECIPIENT_NOT_ACCEPTED');
      error.code = 'SMTP_RECIPIENT_NOT_ACCEPTED';
      throw error;
    }
    console.info('[FORGOT_PASSWORD] SMTP authentication successful', { requestId });
    console.info('[FORGOT_PASSWORD] Email accepted by SMTP', { requestId });
    console.info('[FORGOT_PASSWORD] Message ID received', {
      requestId,
      messageId: typeof info.messageId === 'string' ? info.messageId : null
    });
    return info;
  } catch (error) {
    console.error('[FORGOT_PASSWORD] SMTP delivery failed', {
      requestId,
      ...smtpErrorDetails(error)
    });
    throw error;
  }
};

const verifySmtpConnection = async ({
  smtp = config.smtp,
  createTransport = nodemailer.createTransport
} = {}) => {
  if (!isSmtpConfigured(smtp)) {
    const error = new Error('SMTP_NOT_CONFIGURED');
    error.code = 'SMTP_NOT_CONFIGURED';
    throw error;
  }
  const transport = createSmtpTransport(smtp, createTransport);
  try {
    await transport.verify();
    return true;
  } finally {
    transport.close?.();
  }
};

module.exports = {
  isSmtpConfigured,
  smtpErrorDetails,
  createPasswordResetEmail,
  sendPasswordResetEmail,
  verifySmtpConnection
};
