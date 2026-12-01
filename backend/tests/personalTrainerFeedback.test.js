const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Business = require('../models/Business');
const Feedback = require('../models/Feedback');
const FeedbackSettings = require('../models/FeedbackSettings');
const Member = require('../models/Member');
const TrainerFeedbackLink = require('../models/TrainerFeedbackLink');
const {
  createMemberFeedbackLink,
  getFeedbackSettings,
  getPublicFeedbackForm,
  submitPublicFeedback
} = require('../controllers/personalTrainerController');

const tenantId = '507f1f77bcf86cd799439011';
const businessId = '507f1f77bcf86cd799439012';
const ownerId = '507f1f77bcf86cd799439013';
const memberId = '507f1f77bcf86cd799439014';
const linkId = new mongoose.Types.ObjectId();
const token = 'a'.repeat(43);

const response = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  }
});

const queryResult = value => ({
  select() {
    return this;
  },
  lean: async () => value
});

const businessRecord = {
  businessType: 'Personal Trainer',
  businessName: 'PT Studio'
};

const linkRecord = overrides => ({
  _id: linkId,
  tenantId,
  businessId,
  trainerId: ownerId,
  memberId,
  tokenHash: 'stored-hash',
  expiresAt: new Date(Date.now() + 60_000),
  active: true,
  usedAt: null,
  revokedAt: null,
  ...overrides
});

test('invalid public feedback tokens are rejected without database lookup', async t => {
  const linkFind = t.mock.method(TrainerFeedbackLink, 'findOne', () => {
    throw new Error('Invalid tokens must be rejected before lookup');
  });
  const settingsFind = t.mock.method(FeedbackSettings, 'findOne', () => {
    throw new Error('Invalid tokens must be rejected before lookup');
  });
  const res = response();

  await getPublicFeedbackForm({ params: { token: 'short' } }, res);

  assert.equal(res.statusCode, 404);
  assert.equal(linkFind.mock.calls.length, 0);
  assert.equal(settingsFind.mock.calls.length, 0);
});

test('member feedback link creation issues an opaque, expiring token and revokes older links', async t => {
  let revokeFilter;
  let createdLinks;
  const session = {
    withTransaction: callback => callback(),
    endSession: async () => {}
  };
  t.mock.method(Business, 'findById', () => ({
    select() {
      return this;
    },
    lean: async () => businessRecord
  }));
  t.mock.method(Member, 'findOne', () => queryResult({ _id: memberId }));
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(TrainerFeedbackLink, 'updateMany', async filter => {
    revokeFilter = filter;
    return { modifiedCount: 1 };
  });
  t.mock.method(TrainerFeedbackLink, 'create', async records => {
    createdLinks = records;
    return records;
  });

  const res = response();
  await createMemberFeedbackLink({
    params: { memberId },
    tenantId,
    owner: { _id: ownerId, businessId }
  }, res);

  const issuedToken = res.body.feedbackUrl.split('/').pop();
  assert.equal(res.statusCode, 201);
  assert.match(res.body.feedbackUrl, /\/public\/trainer-feedback\/[A-Za-z0-9_-]{43}$/);
  assert.equal(issuedToken.length, 43);
  assert.equal(createdLinks[0].tokenHash, require('node:crypto').createHash('sha256').update(issuedToken).digest('hex'));
  assert.equal(createdLinks[0].memberId, memberId);
  assert.ok(createdLinks[0].expiresAt.getTime() > Date.now());
  assert.equal(revokeFilter.tenantId, tenantId);
  assert.equal(revokeFilter.businessId, businessId);
  assert.equal(revokeFilter.memberId, memberId);
});

test('trainer feedback settings keep the legacy share link available on the public route', async t => {
  const storedToken = 'b'.repeat(32);
  t.mock.method(Business, 'findById', () => ({
    select() {
      return this;
    },
    lean: async () => businessRecord
  }));
  t.mock.method(FeedbackSettings, 'findOne', () => ({
    select() {
      return this;
    },
    lean: async () => ({
      publicToken: storedToken,
      active: true
    })
  }));

  const res = response();
  await getFeedbackSettings({ tenantId, owner: { _id: ownerId, businessId } }, res);

  assert.equal(res.statusCode, 200);
  assert.match(res.body.feedbackUrl, new RegExp(`/public/trainer-feedback/${storedToken}$`));
});

test('public form resolves only the member and business bound to the opaque token', async t => {
  const linkedMember = { _id: memberId, fullName: 'Client One', phone: '9876543210' };
  t.mock.method(TrainerFeedbackLink, 'findOne', () => ({
    lean: async () => linkRecord()
  }));
  t.mock.method(Business, 'findOne', () => queryResult(businessRecord));
  t.mock.method(Member, 'findOne', () => queryResult(linkedMember));

  const res = response();
  await getPublicFeedbackForm({ params: { token } }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, {
    success: true,
    businessName: 'PT Studio',
    clientName: 'Client One'
  });
  assert.equal(Object.prototype.hasOwnProperty.call(res.body, 'memberId'), false);
});

test('public feedback submission ignores client-supplied identity for member-bound tokens and consumes once', async t => {
  const linkedMember = { _id: memberId, fullName: 'Client One', phone: '9876543210' };
  let savedFeedback;
  let claimFilter;
  const session = {
    withTransaction: callback => callback(),
    endSession: async () => {}
  };
  t.mock.method(TrainerFeedbackLink, 'findOne', () => ({
    lean: async () => linkRecord()
  }));
  t.mock.method(Business, 'findOne', () => queryResult(businessRecord));
  t.mock.method(Member, 'findOne', () => queryResult(linkedMember));
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(TrainerFeedbackLink, 'findOneAndUpdate', async filter => {
    claimFilter = filter;
    return linkRecord();
  });
  t.mock.method(Feedback, 'create', async (documents, options) => {
    assert.equal(options.session, session);
    savedFeedback = documents[0];
    return documents;
  });

  const res = response();
  await submitPublicFeedback({
    params: { token },
    body: {
      clientName: 'Imposter',
      phone: '0000000000',
      memberId: '507f1f77bcf86cd799439099',
      trainerId: '507f1f77bcf86cd799439098',
      rating: 5,
      message: 'Great training'
    }
  }, res);

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.message, 'Thank you! Your feedback has been submitted successfully.');
  assert.equal(savedFeedback.tenantId, tenantId);
  assert.equal(savedFeedback.businessId, businessId);
  assert.equal(savedFeedback.trainerId, ownerId);
  assert.equal(savedFeedback.memberId, memberId);
  assert.equal(savedFeedback.clientName, 'Client One');
  assert.equal(savedFeedback.phone, '9876543210');
  assert.equal(String(savedFeedback.tokenId), String(linkId));
  assert.equal(claimFilter.usedAt, null);
});

test('legacy reusable feedback tokens remain public and store only client-entered identity', async t => {
  const settings = { tenantId, businessId, createdBy: ownerId };
  let savedFeedback;
  t.mock.method(TrainerFeedbackLink, 'findOne', () => ({
    lean: async () => null
  }));
  t.mock.method(FeedbackSettings, 'findOne', () => queryResult(settings));
  t.mock.method(Business, 'findOne', () => queryResult(businessRecord));
  t.mock.method(Feedback, 'create', async document => {
    savedFeedback = document;
    return document;
  });

  const res = response();
  await submitPublicFeedback({
    params: { token },
    body: {
      clientName: 'Client Two',
      phone: '+91 98765 43210',
      memberId: '507f1f77bcf86cd799439099',
      trainerId: '507f1f77bcf86cd799439098',
      rating: 4,
      message: 'Friendly and helpful'
    }
  }, res);

  assert.equal(res.statusCode, 201);
  assert.equal(savedFeedback.tenantId, tenantId);
  assert.equal(savedFeedback.businessId, businessId);
  assert.equal(savedFeedback.trainerId, ownerId);
  assert.equal(savedFeedback.clientName, 'Client Two');
  assert.equal(savedFeedback.phone, '+91 98765 43210');
  assert.equal(savedFeedback.memberId, null);
});

test('used and expired feedback tokens cannot load a form', async t => {
  let link = linkRecord({ usedAt: new Date() });
  t.mock.method(TrainerFeedbackLink, 'findOne', () => ({
    lean: async () => link
  }));

  const usedResponse = response();
  await getPublicFeedbackForm({ params: { token } }, usedResponse);
  assert.equal(usedResponse.statusCode, 404);

  link = linkRecord({ expiresAt: new Date(Date.now() - 1) });
  const expiredResponse = response();
  await getPublicFeedbackForm({ params: { token } }, expiredResponse);
  assert.equal(expiredResponse.statusCode, 404);

  link = linkRecord({ active: false, revokedAt: new Date() });
  const revokedResponse = response();
  await getPublicFeedbackForm({ params: { token } }, revokedResponse);
  assert.equal(revokedResponse.statusCode, 404);
});

test('a used member-bound link rejects a duplicate feedback submission', async t => {
  t.mock.method(TrainerFeedbackLink, 'findOne', () => ({
    lean: async () => linkRecord({ usedAt: new Date() })
  }));
  const createFeedback = t.mock.method(Feedback, 'create', async () => {
    throw new Error('Used tokens must not save another feedback record');
  });
  const res = response();

  await submitPublicFeedback({
    params: { token },
    body: { rating: 5, message: 'Duplicate submission' }
  }, res);

  assert.equal(res.statusCode, 409);
  assert.equal(createFeedback.mock.calls.length, 0);
});

test('feedback index enforces one submission per member-bound token', () => {
  const tokenIndex = Feedback.schema.indexes().find(([keys, options]) =>
    keys.tokenId === 1 && options.unique
  );
  assert.ok(tokenIndex);
  assert.deepEqual(tokenIndex[1].partialFilterExpression, {
    tokenId: { $type: 'objectId' }
  });
});
