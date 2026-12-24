const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Business = require('../models/Business');
const Feedback = require('../models/Feedback');
const FeedbackSettings = require('../models/FeedbackSettings');
const Member = require('../models/Member');
const TrainerFeedbackLink = require('../models/TrainerFeedbackLink');
const {
  getFeedbackSettings,
  updateFeedbackSettings,
  listFeedback,
  deleteFeedback,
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

const mockBusinessLookup = (t, businessType, businessName) => {
  t.mock.method(Business, 'findById', () => ({
    select() {
      return this;
    },
    lean: async () => ({ businessType, businessName })
  }));
};

const mockReusableTarget = (t, {
  businessType = 'Personal Trainer',
  scopeType = 'trainer',
  scopeId = ownerId,
  active = true,
  createdBy = ownerId
} = {}) => {
  const settings = {
    tenantId,
    businessId,
    scopeType,
    scopeId,
    createdBy,
    active
  };
  t.mock.method(TrainerFeedbackLink, 'findOne', () => ({ lean: async () => null }));
  t.mock.method(FeedbackSettings, 'findOne', () => queryResult(settings));
  t.mock.method(Business, 'findOne', () => queryResult({
    businessType,
    businessName: 'Fitness Studio'
  }));
  return settings;
};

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

test('feedback settings create an opaque link scoped to its PT account', async t => {
  mockBusinessLookup(t, 'Personal Trainer', 'PT Studio');
  const storedSettings = {
    publicToken: 'b'.repeat(32),
    active: true
  };
  const settingsFind = t.mock.method(FeedbackSettings, 'findOne', () => queryResult(null));
  const createSettings = t.mock.method(FeedbackSettings, 'findOneAndUpdate', () => queryResult(storedSettings));
  const res = response();

  await getFeedbackSettings({ tenantId, owner: { _id: ownerId, businessId } }, res);

  assert.equal(res.statusCode, 200);
  assert.match(res.body.feedbackUrl, new RegExp(`/public/trainer-feedback/${storedSettings.publicToken}$`));
  assert.equal(res.body.active, true);
  assert.equal(settingsFind.mock.calls[0].arguments[0].scopeType, 'trainer');
  assert.equal(settingsFind.mock.calls[0].arguments[0].scopeId, ownerId);
  assert.equal(createSettings.mock.calls[0].arguments[0].scopeId, ownerId);
  assert.equal(settingsFind.mock.calls.length, 2);
  assert.deepEqual(settingsFind.mock.calls[1].arguments[0], {
    tenantId,
    businessId,
    createdBy: ownerId,
    $or: [
      { scopeType: { $exists: false } },
      { scopeId: { $exists: false } }
    ]
  });
});

test('existing partially scoped PT settings are backfilled without rotating their token', async t => {
  mockBusinessLookup(t, 'Personal Trainer', 'PT Studio');
  const oldSettings = {
    _id: 'legacy-settings',
    tenantId,
    businessId,
    createdBy: ownerId,
    scopeType: 'trainer',
    publicToken: 'd'.repeat(32),
    active: false
  };
  let settingsLookupCount = 0;
  let migrationFilter;
  let migrationUpdate;
  t.mock.method(FeedbackSettings, 'findOne', filter => {
    settingsLookupCount += 1;
    return queryResult(settingsLookupCount === 1 ? null : oldSettings);
  });
  t.mock.method(FeedbackSettings, 'findOneAndUpdate', (filter, update) => {
    migrationFilter = filter;
    migrationUpdate = update;
    return queryResult({ ...oldSettings, ...update.$set });
  });
  const res = response();

  await getFeedbackSettings({ tenantId, owner: { _id: ownerId, businessId } }, res);

  assert.equal(res.statusCode, 200);
  assert.match(res.body.feedbackUrl, new RegExp(`/public/trainer-feedback/${oldSettings.publicToken}$`));
  assert.equal(res.body.active, false);
  assert.equal(migrationFilter._id, oldSettings._id);
  assert.deepEqual(migrationUpdate, { $set: { scopeType: 'trainer', scopeId: ownerId } });
  assert.equal(settingsLookupCount, 2);
});

test('Gym Owner links are business scoped and do not acquire trainer identity', async t => {
  mockBusinessLookup(t, 'Gym', 'Owner Gym');
  const res = response();
  let filter;
  t.mock.method(FeedbackSettings, 'findOne', query => {
    filter = query;
    return queryResult({
    publicToken: 'c'.repeat(32),
    active: true
    });
  });

  await getFeedbackSettings({ tenantId, owner: { _id: ownerId, businessId } }, res);

  assert.equal(res.statusCode, 200);
  assert.match(res.body.feedbackUrl, new RegExp(`/public/feedback/${'c'.repeat(32)}$`));
  assert.equal(filter.scopeType, 'business');
  assert.equal(filter.scopeId, businessId);
});

test('collection can be disabled without changing the permanent token', async t => {
  mockBusinessLookup(t, 'Personal Trainer', 'PT Studio');
  let updateFilter;
  let update;
  t.mock.method(FeedbackSettings, 'findOneAndUpdate', (filter, changes) => {
    updateFilter = filter;
    update = changes;
    return queryResult({ active: false });
  });
  const res = response();

  await updateFeedbackSettings({
    tenantId,
    owner: { _id: ownerId, businessId },
    body: { active: false }
  }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(updateFilter, { tenantId, businessId, scopeType: 'trainer', scopeId: ownerId });
  assert.deepEqual(update, { $set: { active: false } });
  assert.equal(res.body.active, false);
  assert.equal(Object.hasOwn(res.body, 'feedbackUrl'), false);
});

test('disabled permanent links return an explicit unavailable state', async t => {
  mockReusableTarget(t, { active: false });
  const res = response();

  await getPublicFeedbackForm({ params: { token } }, res);

  assert.equal(res.statusCode, 410);
  assert.equal(res.body.code, 'FEEDBACK_LINK_DISABLED');
});

test('permanent PT token accepts repeated submissions and ignores submitted tenant identity', async t => {
  mockReusableTarget(t);
  const saved = [];
  t.mock.method(Feedback, 'create', async document => {
    saved.push(document);
    return document;
  });

  const form = {
    clientName: 'Client One',
    phone: '+91 98765 43210',
    rating: 5,
    serviceRating: 4,
    trainerRating: 5,
    message: 'Great training\nVery helpful',
    suggestions: 'More evening sessions',
    tenantId: '507f1f77bcf86cd799439099',
    businessId: '507f1f77bcf86cd799439098',
    trainerId: '507f1f77bcf86cd799439097',
    memberId: '507f1f77bcf86cd799439096'
  };

  const first = response();
  await submitPublicFeedback({ params: { token }, body: form }, first);
  const second = response();
  await submitPublicFeedback({
    params: { token },
    body: { ...form, clientName: 'Client Two', rating: 4 }
  }, second);

  assert.equal(first.statusCode, 201);
  assert.equal(second.statusCode, 201);
  assert.equal(saved.length, 2);
  assert.equal(saved[0].tenantId, tenantId);
  assert.equal(saved[0].businessId, businessId);
  assert.equal(saved[0].trainerId, ownerId);
  assert.equal(saved[0].memberId, null);
  assert.equal(saved[0].clientName, 'Client One');
  assert.equal(saved[0].serviceRating, 4);
  assert.equal(saved[0].trainerRating, 5);
  assert.equal(saved[0].suggestions, 'More evening sessions');
  assert.equal(Object.hasOwn(saved[0], 'tokenId'), false);
  assert.equal(saved[1].clientName, 'Client Two');
});

test('permanent Gym feedback is stored at business scope and never assigned to a trainer', async t => {
  mockReusableTarget(t, {
    businessType: 'Gym',
    scopeType: 'business',
    scopeId: businessId
  });
  let savedFeedback;
  t.mock.method(Feedback, 'create', async document => {
    savedFeedback = document;
    return document;
  });
  const res = response();

  await submitPublicFeedback({
    params: { token },
    body: { clientName: 'Gym Client', rating: 4, message: 'Great facilities' }
  }, res);

  assert.equal(res.statusCode, 201);
  assert.equal(savedFeedback.tenantId, tenantId);
  assert.equal(savedFeedback.businessId, businessId);
  assert.equal(savedFeedback.trainerId, null);
  assert.equal(savedFeedback.memberId, null);
});

test('legacy member URLs do not reveal member records in the public form response', async t => {
  t.mock.method(TrainerFeedbackLink, 'findOne', () => ({
    lean: async () => linkRecord()
  }));
  t.mock.method(Business, 'findOne', () => queryResult({
    businessType: 'Personal Trainer',
    businessName: 'PT Studio'
  }));
  t.mock.method(Member, 'findOne', () => queryResult({
    _id: memberId,
    fullName: 'Private Member Name',
    phone: '9876543210'
  }));
  const res = response();

  await getPublicFeedbackForm({ params: { token } }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, {
    success: true,
    businessName: 'PT Studio',
    clientName: ''
  });
  assert.equal(JSON.stringify(res.body).includes('Private Member Name'), false);
  assert.equal(JSON.stringify(res.body).includes('9876543210'), false);
});

test('public validation and honeypot rejection never write feedback', async t => {
  mockReusableTarget(t);
  const create = t.mock.method(Feedback, 'create', async () => {
    throw new Error('Invalid public feedback must not be stored');
  });
  const invalidRating = response();
  await submitPublicFeedback({
    params: { token },
    body: { clientName: 'Client', rating: 5, serviceRating: 6, message: 'Good' }
  }, invalidRating);
  assert.equal(invalidRating.statusCode, 400);

  const spam = response();
  await submitPublicFeedback({
    params: { token },
    body: { clientName: 'Bot', rating: 5, message: 'Spam', website: 'filled' }
  }, spam);
  assert.equal(spam.statusCode, 400);
  assert.equal(spam.body.code, 'FEEDBACK_SPAM_REJECTED');
  assert.equal(create.mock.calls.length, 0);
});

test('database save failures return an error instead of reporting feedback success', async t => {
  mockReusableTarget(t);
  t.mock.method(Feedback, 'create', async () => {
    throw Object.assign(new Error('database unavailable'), { code: 'DB_UNAVAILABLE' });
  });
  const res = response();

  await submitPublicFeedback({
    params: { token },
    body: { clientName: 'Client', rating: 5, message: 'Good session' }
  }, res);

  assert.equal(res.statusCode, 500);
  assert.equal(res.body.success, false);
  assert.notEqual(res.body.message, 'Thank you! Your feedback has been submitted successfully.');
});

test('feedback dashboards filter, sort, paginate, and summarize within account scope', async t => {
  mockBusinessLookup(t, 'Personal Trainer', 'PT Studio');
  const feedback = [{ _id: 'feedback-1', clientName: 'PT Client', rating: 5 }];
  let queryFilter;
  let aggregatePipeline;
  const listQuery = {
    select() { return this; },
    sort(value) {
      assert.deepEqual(value, { rating: -1, createdAt: -1, _id: -1 });
      return this;
    },
    skip() { return this; },
    limit() { return this; },
    lean: async () => feedback
  };
  t.mock.method(Feedback, 'find', filter => {
    queryFilter = filter;
    return listQuery;
  });
  t.mock.method(Feedback, 'countDocuments', async () => 1);
  t.mock.method(Feedback, 'aggregate', async pipeline => {
    aggregatePipeline = pipeline;
    return [{
      total: 2,
      averageRating: 4.5,
      oneStar: 0,
      twoStar: 0,
      threeStar: 0,
      fourStar: 1,
      fiveStar: 1
    }];
  });

  const res = response();
  await listFeedback({
    tenantId,
    owner: { _id: ownerId, businessId },
    query: { rating: '5', sort: 'highest', search: 'PT' }
  }, res);

  assert.deepEqual(queryFilter, {
    tenantId,
    businessId,
    trainerId: ownerId,
    rating: 5,
    clientName: { $regex: 'PT', $options: 'i' }
  });
  assert.deepEqual(aggregatePipeline[0].$match, { tenantId, businessId, trainerId: ownerId });
  assert.equal(res.body.summary.total, 2);
  assert.equal(res.body.summary.averageRating, 4.5);
  assert.equal(res.body.summary.ratingCounts[5], 1);
  assert.deepEqual(res.body.feedback, feedback);
});

test('Gym feedback dashboards include all feedback for their own business', async t => {
  mockBusinessLookup(t, 'Gym', 'Owner Gym');
  let filter;
  t.mock.method(Feedback, 'find', query => {
    filter = query;
    return {
      select() { return this; },
      sort() { return this; },
      skip() { return this; },
      limit() { return this; },
      lean: async () => []
    };
  });
  t.mock.method(Feedback, 'countDocuments', async () => 0);
  t.mock.method(Feedback, 'aggregate', async () => []);
  const res = response();

  await listFeedback({
    tenantId,
    owner: { _id: ownerId, businessId },
    query: {}
  }, res);

  assert.deepEqual(filter, { tenantId, businessId });
  assert.equal(res.body.summary.total, 0);
});

test('feedback deletion scopes PT and Owner requests to the authenticated account', async t => {
  let businessType = 'Personal Trainer';
  const filters = [];
  t.mock.method(Business, 'findById', () => ({
    select() {
      return this;
    },
    lean: async () => ({ businessType, businessName: 'Fitness Studio' })
  }));
  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: callback => callback(),
    endSession: async () => {}
  }));
  t.mock.method(Feedback, 'findOne', filter => {
    filters.push(filter);
    return { session: async () => null };
  });

  const ptFeedbackId = new mongoose.Types.ObjectId().toString();
  const ptResponse = response();
  await deleteFeedback({
    params: { id: ptFeedbackId },
    tenantId,
    owner: { _id: ownerId, businessId }
  }, ptResponse);

  businessType = 'Gym';
  const ownerFeedbackId = new mongoose.Types.ObjectId().toString();
  const ownerResponse = response();
  await deleteFeedback({
    params: { id: ownerFeedbackId },
    tenantId,
    owner: { _id: ownerId, businessId }
  }, ownerResponse);

  assert.equal(ptResponse.statusCode, 404);
  assert.equal(ownerResponse.statusCode, 404);
  assert.deepEqual(filters[0], {
    _id: ptFeedbackId,
    tenantId,
    businessId,
    trainerId: ownerId
  });
  assert.deepEqual(filters[1], {
    _id: ownerFeedbackId,
    tenantId,
    businessId
  });
});

test('legacy member links remain readable without substituting private member details', async t => {
  const linkedMember = { _id: memberId };
  const session = {
    withTransaction: callback => callback(),
    endSession: async () => {}
  };
  let savedFeedback;
  t.mock.method(TrainerFeedbackLink, 'findOne', () => ({
    lean: async () => linkRecord()
  }));
  t.mock.method(Business, 'findOne', () => queryResult({
    businessType: 'Personal Trainer',
    businessName: 'PT Studio'
  }));
  t.mock.method(Member, 'findOne', () => queryResult(linkedMember));
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(TrainerFeedbackLink, 'findOneAndUpdate', async () => linkRecord());
  t.mock.method(Feedback, 'create', async documents => {
    savedFeedback = documents[0];
    return documents;
  });
  const res = response();

  await submitPublicFeedback({
    params: { token },
    body: { clientName: 'Imposter', rating: 5, message: 'Great training' }
  }, res);

  assert.equal(res.statusCode, 201);
  assert.equal(savedFeedback.tenantId, tenantId);
  assert.equal(savedFeedback.businessId, businessId);
  assert.equal(savedFeedback.trainerId, ownerId);
  assert.equal(savedFeedback.memberId, memberId);
  assert.equal(savedFeedback.clientName, 'Imposter');
  assert.equal(savedFeedback.phone, '');
  assert.equal(String(savedFeedback.tokenId), String(linkId));
});

test('feedback indexes preserve token constraints while scope uniqueness is migration-managed', () => {
  const tokenIndex = Feedback.schema.indexes().find(([keys, options]) =>
    keys.tokenId === 1 && options.unique
  );
  const accountScopeIndex = FeedbackSettings.schema.indexes().find(([keys, options]) =>
    keys.scopeType === 1 && keys.scopeId === 1 && options.unique
  );
  assert.ok(tokenIndex);
  assert.deepEqual(tokenIndex[1].partialFilterExpression, {
    tokenId: { $type: 'objectId' }
  });
  assert.equal(accountScopeIndex, undefined);
  assert.equal(FeedbackSettings.schema.path('businessId').options.unique, undefined);
});
