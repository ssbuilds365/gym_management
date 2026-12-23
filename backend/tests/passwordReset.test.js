const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const Owner = require('../models/Owner');
const {
  PASSWORD_RESET_TTL_MS,
  hashResetToken,
  validateResetPassword,
  requestPasswordReset,
  findValidPasswordReset,
  resetOwnerPassword
} = require('../services/passwordReset');
const {
  smtpErrorDetails,
  verifySmtpConnection,
  createPasswordResetEmail,
  sendPasswordResetEmail
} = require('../services/passwordResetEmail');
const {
  forgotPassword: forgotPasswordController,
  resetPassword: resetPasswordController
} = require('../controllers/authController');

const smtp = {
  host: 'smtp.example.test',
  port: 587,
  user: 'sender@example.test',
  pass: 'smtp-test-secret',
  from: 'SS Fitness Manager <sender@example.test>'
};

const callResetPasswordController = async body => {
  let statusCode = 200;
  let payload;
  const response = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(value) {
      payload = value;
      return this;
    }
  };

  await resetPasswordController({ body }, response);
  return { statusCode, payload };
};

const callForgotPasswordController = async body => {
  const res = {
    statusCode: 200,
    headers: {},
    status(code) {
      this.statusCode = code;
      return this;
    },
    set(name, value) {
      this.headers[name] = value;
      return this;
    },
    json(payload) {
      this.payload = payload;
      return this;
    }
  };
  await forgotPasswordController({ body }, res);
  return res;
};

const createHarness = async () => {
  const owner = {
    _id: 'owner-a',
    tenantId: 'tenant-a',
    email: 'owner@example.test',
    name: 'Owner',
    isActive: true,
    password: await bcrypt.hash('OldPassword1!', 4),
    passwordChangedAt: null
  };
  const sessions = [
    { ownerId: owner._id, tenantId: owner.tenantId, revokedAt: null },
    { ownerId: owner._id, tenantId: owner.tenantId, revokedAt: null },
    { ownerId: 'owner-b', tenantId: 'tenant-b', revokedAt: null }
  ];
  const records = [];
  const audits = [];
  let transactionEnded = false;
  const ownerModel = {
    find: filter => ({
      select: () => ({
        limit: async max => {
          const matches = filter._id
            ? filter._id === owner._id && filter.tenantId === owner.tenantId &&
              filter.isActive === true ? [owner] : []
            : filter.email === owner.email && filter.isActive === true ? [owner] : [];
          return matches.slice(0, max);
        }
      })
    }),
    findOne: (filter) => ({
      select: async () => filter._id
        ? filter._id === owner._id && filter.tenantId === owner.tenantId &&
          filter.isActive === true ? owner : null
        : filter.email === owner.email && filter.isActive === true ? owner : null
    }),
    updateOne: async (filter, update, options) => {
      assert.ok(options.session);
      if (
        filter._id !== owner._id ||
        filter.tenantId !== owner.tenantId ||
        filter.password !== owner.password
      ) return { matchedCount: 0 };
      Object.assign(owner, update.$set);
      return { matchedCount: 1 };
    }
  };
  const resetTokenModel = {
    create: async data => {
      const record = { ...data, _id: `reset-${records.length + 1}`, usedAt: null };
      records.push(record);
      return record;
    },
    findOne: filter => ({
      select: async () => records.find(record =>
        record.tokenHash === filter.tokenHash &&
        record.usedAt === filter.usedAt &&
        record.expiresAt > filter.expiresAt.$gt
      ) || null
    }),
    updateOne: async (filter, update, options = {}) => {
      if (options.session) assert.ok(options.session);
      const record = records.find(item =>
        item._id === filter._id &&
        (filter.tokenHash === undefined || item.tokenHash === filter.tokenHash) &&
        (filter.ownerId === undefined || item.ownerId === filter.ownerId) &&
        (filter.tenantId === undefined || item.tenantId === filter.tenantId) &&
        (filter.usedAt === undefined || item.usedAt === filter.usedAt) &&
        (!filter.expiresAt || item.expiresAt > filter.expiresAt.$gt)
      );
      if (!record) return { matchedCount: 0 };
      Object.assign(record, update.$set);
      return { matchedCount: 1 };
    },
    updateMany: async (filter, update, options = {}) => {
      if (options.session) assert.ok(options.session);
      for (const record of records) {
        if (
          (filter.ownerId === undefined || record.ownerId === filter.ownerId) &&
          (filter.tenantId === undefined || record.tenantId === filter.tenantId) &&
          (filter.usedAt === undefined || record.usedAt === filter.usedAt)
        ) Object.assign(record, update.$set);
      }
    }
  };
  const sessionModel = {
    updateMany: async (filter, update, options) => {
      assert.ok(options.session);
      for (const session of sessions) {
        if (
          session.ownerId === filter.ownerId &&
          session.tenantId === filter.tenantId &&
          session.revokedAt === filter.revokedAt
        ) Object.assign(session, update.$set);
      }
    }
  };
  const auditModel = {
    create: async (items, options) => {
      assert.ok(options.session);
      audits.push(...items);
    }
  };
  const mongooseInstance = {
    startSession: async () => ({
      withTransaction: async callback => callback(),
      endSession: async () => { transactionEnded = true; }
    })
  };
  return {
    owner,
    sessions,
    records,
    audits,
    get transactionEnded() { return transactionEnded; },
    dependencies: { ownerModel, resetTokenModel, sessionModel, auditModel, mongooseInstance }
  };
};

test('forgot password stores only a hashed, expiring token and emails the reset URL', async () => {
  const harness = await createHarness();
  const now = new Date('2026-11-05T00:00:00.000Z');
  let emailPayload;
  const result = await requestPasswordReset({
    email: harness.owner.email,
    frontendUrl: 'https://gym.example.test',
    nodeEnv: 'production',
    smtp,
    now,
    emailSender: async payload => { emailPayload = payload; },
    ownerModel: harness.dependencies.ownerModel,
    resetTokenModel: harness.dependencies.resetTokenModel
  });
  const resetUrl = new URL(emailPayload.resetUrl);
  const rawToken = resetUrl.searchParams.get('token');

  assert.deepEqual(result, { success: true });
  assert.equal(resetUrl.origin, 'https://gym.example.test');
  assert.equal(resetUrl.pathname, '/reset-password');
  assert.match(rawToken, /^[a-f0-9]{64}$/);
  assert.equal(harness.records[0].tokenHash, hashResetToken(rawToken));
  assert.equal(harness.records[0].tokenHash.includes(rawToken), false);
  assert.equal(harness.records[0].expiresAt.getTime(), now.getTime() + PASSWORD_RESET_TTL_MS);
  assert.equal(PASSWORD_RESET_TTL_MS, 30 * 60 * 1000);
});

test('unknown email receives the same generic service result without creating a token', async () => {
  const harness = await createHarness();
  let emailSent = false;
  const result = await requestPasswordReset({
    email: 'unknown@example.test',
    smtp,
    frontendUrl: 'http://localhost:4200',
    ownerModel: harness.dependencies.ownerModel,
    resetTokenModel: harness.dependencies.resetTokenModel,
    emailSender: async () => { emailSent = true; }
  });

  test('forgot endpoint keeps an unknown-email response generic and returns a support reference', async t => {
    t.mock.method(Owner, 'find', () => ({
      select: () => ({
        limit: async () => []
      })
    }));
    const res = await callForgotPasswordController({ email: 'unknown@example.test' });

    assert.equal(res.statusCode, 202);
    assert.equal(res.payload.requestAccepted, true);
    assert.equal(res.payload.requestId, res.headers['X-Request-ID']);
    assert.match(res.payload.message, /If an account matches this email/);
    assert.equal(res.payload.message.includes('sent successfully'), false);
  });

  assert.deepEqual(result, { success: true });
  assert.equal(emailSent, false);
  assert.equal(harness.records.length, 0);
});

test('Gym Owner and Personal Trainer accounts resolve independently through the shared Owner model', async () => {
  const harness = await createHarness();
  const trainer = {
    _id: 'trainer-owner',
    tenantId: 'trainer-tenant',
    email: 'trainer@example.test',
    name: 'Trainer',
    isActive: true
  };
  const ownerModel = {
    find: filter => ({
      select: () => ({
        limit: async max => [harness.owner, trainer].filter(account =>
          account.email === filter.email && account.isActive === filter.isActive
        ).slice(0, max)
      })
    })
  };
  const deliveredTo = [];
  const emailSender = async payload => {
    deliveredTo.push({ email: payload.email, requestId: payload.requestId });
  };

  await Promise.all([
    requestPasswordReset({
      email: harness.owner.email,
      requestId: 'owner-request',
      smtp,
      frontendUrl: 'http://localhost:4200',
      ownerModel,
      resetTokenModel: harness.dependencies.resetTokenModel,
      emailSender
    }),
    requestPasswordReset({
      email: trainer.email,
      requestId: 'trainer-request',
      smtp,
      frontendUrl: 'http://localhost:4200',
      ownerModel,
      resetTokenModel: harness.dependencies.resetTokenModel,
      emailSender
    })
  ]);

  assert.deepEqual(deliveredTo.map(item => item.email).sort(), [
    'owner@example.test',
    'trainer@example.test'
  ]);
  assert.deepEqual(harness.records.map(record => [record.ownerId, record.tenantId]).sort(), [
    ['owner-a', 'tenant-a'],
    ['trainer-owner', 'trainer-tenant']
  ]);
});

test('ambiguous active email matches are rejected without sending or creating a token', async () => {
  const harness = await createHarness();
  const matchingOwners = [
    harness.owner,
    { ...harness.owner, _id: 'duplicate-owner', tenantId: 'duplicate-tenant' }
  ];
  let emailSent = false;
  await assert.rejects(requestPasswordReset({
    email: harness.owner.email,
    smtp,
    frontendUrl: 'http://localhost:4200',
    ownerModel: {
      find: filter => ({
        select: () => ({
          limit: async max => matchingOwners
            .filter(account => account.email === filter.email && account.isActive === filter.isActive)
            .slice(0, max)
        })
      })
    },
    resetTokenModel: harness.dependencies.resetTokenModel,
    emailSender: async () => { emailSent = true; }
  }), error => error.code === 'PASSWORD_RESET_ACCOUNT_AMBIGUOUS');

  assert.equal(emailSent, false);
  assert.equal(harness.records.length, 0);
});

test('production reset links reject non-HTTPS frontend configuration before owner lookup', async () => {
  const harness = await createHarness();
  let queriedOwners = false;
  await assert.rejects(requestPasswordReset({
    email: harness.owner.email,
    smtp,
    frontendUrl: 'http://gym.example.test',
    nodeEnv: 'production',
    ownerModel: {
      findOne: () => {
        queriedOwners = true;
        throw new Error('owner lookup must not happen');
      }
    },
    resetTokenModel: harness.dependencies.resetTokenModel,
    emailSender: async () => {}
  }), error => error.code === 'RESET_URL_MUST_USE_HTTPS');
  assert.equal(queriedOwners, false);
});

test('production reset links reject HTTPS localhost origins before owner lookup', async () => {
  const harness = await createHarness();
  let queriedOwners = false;
  await assert.rejects(requestPasswordReset({
    email: harness.owner.email,
    smtp,
    frontendUrl: 'https://localhost:4200',
    nodeEnv: 'production',
    ownerModel: {
      find: () => {
        queriedOwners = true;
        throw new Error('owner lookup must not happen');
      }
    },
    resetTokenModel: harness.dependencies.resetTokenModel,
    emailSender: async () => {}
  }), error => error.code === 'RESET_URL_INVALID');
  assert.equal(queriedOwners, false);
  assert.equal(harness.records.length, 0);
});

test('email failure invalidates the generated reset token and reports delivery failure', async () => {
  const harness = await createHarness();
  await assert.rejects(requestPasswordReset({
    email: harness.owner.email,
    smtp,
    frontendUrl: 'http://localhost:4200',
    ownerModel: harness.dependencies.ownerModel,
    resetTokenModel: harness.dependencies.resetTokenModel,
    emailSender: async () => { throw new Error('private smtp detail'); }
  }), error => error.code === 'PASSWORD_RESET_EMAIL_DELIVERY_FAILED');

  assert.equal(harness.records.length, 1);
  assert.ok(harness.records[0].usedAt instanceof Date);
});

test('password reset rejects expired and reused tokens', async () => {
  const harness = await createHarness();
  const expired = {
    _id: 'expired',
    ownerId: harness.owner._id,
    tenantId: harness.owner.tenantId,
    tokenHash: hashResetToken('a'.repeat(64)),
    expiresAt: new Date(Date.now() - 1000),
    usedAt: null
  };
  harness.records.push(expired);
  assert.equal(await findValidPasswordReset({
    token: 'a'.repeat(64),
    resetTokenModel: harness.dependencies.resetTokenModel
  }), null);

  const rawToken = 'b'.repeat(64);
  harness.records.push({
    _id: 'used',
    ownerId: harness.owner._id,
    tenantId: harness.owner.tenantId,
    tokenHash: hashResetToken(rawToken),
    expiresAt: new Date(Date.now() + 60_000),
    usedAt: new Date()
  });
  assert.equal(await findValidPasswordReset({
    token: rawToken,
    resetTokenModel: harness.dependencies.resetTokenModel
  }), null);
});

test('token validation is read-only and leaves a valid token usable', async () => {
  const harness = await createHarness();
  const token = 'c'.repeat(64);
  const record = {
    _id: 'valid-read-only',
    ownerId: harness.owner._id,
    tenantId: harness.owner.tenantId,
    tokenHash: hashResetToken(token),
    expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    usedAt: null
  };
  harness.records.push(record);

  const validated = await findValidPasswordReset({
    token,
    resetTokenModel: harness.dependencies.resetTokenModel
  });

  assert.equal(validated, record);
  assert.equal(record.usedAt, null);
});

test('valid reset changes password once and revokes sessions only for that owner', async () => {
  const harness = await createHarness();
  const rawToken = 'c'.repeat(64);
  const now = new Date('2026-11-05T00:00:00.000Z');
  harness.records.push({
    _id: 'valid',
    ownerId: harness.owner._id,
    tenantId: harness.owner.tenantId,
    tokenHash: hashResetToken(rawToken),
    expiresAt: new Date(now.getTime() + 60_000),
    usedAt: null
  });

  const result = await resetOwnerPassword({
    token: rawToken,
    newPassword: 'NewPassword2!',
    now,
    ...harness.dependencies
  });

  assert.deepEqual(result, { success: true });
  assert.equal(await bcrypt.compare('OldPassword1!', harness.owner.password), false);
  assert.equal(await bcrypt.compare('NewPassword2!', harness.owner.password), true);
  assert.equal(harness.records[0].usedAt, now);
  assert.ok(harness.sessions.slice(0, 2).every(
    session => session.revokedAt === now && session.revokedReason === 'password_changed'
  ));
  assert.equal(harness.sessions[2].revokedAt, null);
  assert.equal(harness.audits[0].action, 'PASSWORD_RESET');
  assert.equal(harness.audits[0].ownerId, harness.owner._id);
  assert.equal(JSON.stringify(harness.audits).includes('NewPassword2!'), false);
  assert.equal(harness.transactionEnded, true);
  assert.deepEqual(await resetOwnerPassword({
    token: rawToken,
    newPassword: 'AnotherPassword3!',
    now,
    ...harness.dependencies
  }), { error: 'RESET_TOKEN_INVALID' });
});

test('reset email is branded and SMTP credentials remain transport-only', async () => {
  const resetUrl = 'https://gym.example.test/reset-password?token=abc';
  const content = createPasswordResetEmail({
    resetUrl,
    ownerName: '<Owner>'
  });
  assert.equal(content.subject, 'Reset Your SS Fitness Manager Password');
  assert.match(content.html, /SS FITNESS/);
  assert.ok(content.html.includes(`href="${resetUrl}"`));
  assert.ok(content.text.includes(resetUrl));
  assert.match(content.html, /30 minutes/);
  assert.match(content.text, /SS Builds365/);
  assert.match(content.text, /valid for 30 minutes/);
  assert.match(content.html, /&lt;Owner&gt;/);
  assert.match(content.text, /ignore this email/);

  let transportConfig;
  let sentMessage;
  await sendPasswordResetEmail({
    email: 'owner@example.test',
    ownerName: 'Owner',
    resetUrl: 'https://gym.example.test/reset-password?token=secret',
    smtp: { ...smtp, port: 465 },
    createTransport: settings => {
      transportConfig = settings;
      return {
        sendMail: async message => {
          sentMessage = message;
          return { accepted: ['owner@example.test'], messageId: '<message@example.test>' };
        }
      };
    }
  });

  test('reset passwords require length and mixed character classes', () => {
    assert.equal(validateResetPassword('NewPassword2!'), '');
    assert.match(validateResetPassword('password123'), /uppercase and lowercase/);
    assert.match(validateResetPassword('PasswordOnly!'), /uppercase and lowercase/);
  });
  assert.equal(transportConfig.secure, true);
  assert.equal(transportConfig.requireTLS, false);
  assert.equal(transportConfig.tls.minVersion, 'TLSv1.2');
  assert.deepEqual(transportConfig.auth, { user: smtp.user, pass: smtp.pass });
  assert.equal(sentMessage.to, 'owner@example.test');
  assert.equal(sentMessage.from, smtp.from);

  await sendPasswordResetEmail({
    email: 'owner@example.test',
    ownerName: 'Owner',
    resetUrl: 'https://gym.example.test/reset-password?token=secret',
    smtp,
    createTransport: settings => {
      transportConfig = settings;
      return {
        sendMail: async () => ({
          accepted: ['owner@example.test'],
          messageId: '<message@example.test>'
        })
      };
    }
  });
  assert.equal(transportConfig.secure, false);
  assert.equal(transportConfig.requireTLS, true);
  assert.equal(transportConfig.tls.minVersion, 'TLSv1.2');
});

test('SMTP delivery requires the recipient to be accepted and supports safe connectivity verification', async () => {
  await assert.rejects(sendPasswordResetEmail({
    email: 'owner@example.test',
    resetUrl: 'https://gym.example.test/reset-password?token=secret',
    smtp,
    createTransport: () => ({
      sendMail: async () => ({ accepted: [], rejected: ['owner@example.test'] })
    })
  }), error => error.code === 'SMTP_RECIPIENT_NOT_ACCEPTED');

  let transportConfig;
  let verified = false;
  let closed = false;
  const result = await verifySmtpConnection({
    smtp,
    createTransport: settings => {
      transportConfig = settings;
      return {
        verify: async () => { verified = true; },
        close: () => { closed = true; }
      };
    }
  });

  assert.equal(result, true);
  assert.equal(verified, true);
  assert.equal(closed, true);
  assert.equal(transportConfig.secure, false);
  assert.equal(transportConfig.requireTLS, true);
});

test('reset endpoint reports retryable password errors separately from invalid tokens', async () => {
  const weakPassword = await callResetPasswordController({
    token: 'a'.repeat(64),
    newPassword: 'weak',
    confirmPassword: 'weak'
  });
  assert.equal(weakPassword.payload.code, 'NEW_PASSWORD_INVALID');

  const mismatch = await callResetPasswordController({
    token: 'a'.repeat(64),
    newPassword: 'StrongPassword1!',
    confirmPassword: 'DifferentPassword1!'
  });
  assert.equal(mismatch.payload.code, 'PASSWORD_CONFIRMATION_MISMATCH');

  const invalidToken = await callResetPasswordController({
    token: 'not-a-token',
    newPassword: 'StrongPassword1!',
    confirmPassword: 'StrongPassword1!'
  });
  assert.equal(invalidToken.payload.code, 'RESET_TOKEN_INVALID');
});

test('SMTP diagnostics classify failures without returning server messages', () => {
  assert.deepEqual(smtpErrorDetails({
    name: 'Error',
    code: 'EAUTH',
    responseCode: 535,
    message: 'Sensitive server response'
  }), {
    category: 'authentication',
    errorName: 'Error',
    errorCode: 'EAUTH',
    responseCode: 535
  });
});

test('SMTP is unavailable unless credentials are complete and TLS-capable ports are selected', async () => {
  await assert.rejects(sendPasswordResetEmail({
    email: 'owner@example.test',
    resetUrl: 'https://gym.example.test/reset-password?token=secret',
    smtp: { ...smtp, port: 25 },
    createTransport: () => { throw new Error('transport must not be created'); }
  }), error => error.code === 'SMTP_NOT_CONFIGURED');

  await assert.rejects(sendPasswordResetEmail({
    email: 'owner@example.test',
    resetUrl: 'https://gym.example.test/reset-password?token=secret',
    smtp: { ...smtp, pass: '' },
    createTransport: () => { throw new Error('transport must not be created'); }
  }), error => error.code === 'SMTP_NOT_CONFIGURED');
});
