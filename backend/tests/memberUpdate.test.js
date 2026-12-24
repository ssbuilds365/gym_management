const test = require('node:test');
const assert = require('node:assert/strict');
const Member = require('../models/Member');
const { updateMember } = require('../controllers/memberController');

const createResponse = () => ({
  statusCode: 200,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  }
});

for (const role of ['Gym Owner', 'Personal Trainer']) {
  test(`${role} member updates save profile fields within the authenticated business`, async t => {
    const tenantId = 'tenant-id';
    const businessId = 'business-id';
    const memberId = 'member-id';
    let capturedFilter;
    let capturedUpdate;
    let capturedOptions;

    t.mock.method(Member, 'findOneAndUpdate', async (filter, update, options) => {
      capturedFilter = filter;
      capturedUpdate = update;
      capturedOptions = options;
      return { _id: memberId, ...update.$set };
    });

    const response = createResponse();
    await updateMember({
      params: { id: memberId },
      tenantId,
      owner: { businessId, role },
      body: {
        fullName: '  Updated Member  ',
        phone: ' 9876543210 ',
        email: ' MEMBER@EXAMPLE.COM ',
        gender: 'Female',
        dateOfBirth: '',
        address: 'Updated address',
        emergencyContact: '',
        joiningDate: '',
        status: 'Active',
        notes: '',
        agreedTrainingFee: 999,
        trainingPlanName: 'Ignored by member profile update',
        businessId: 'untrusted-business'
      }
    }, response);

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.success, true);
    assert.equal(response.body.message, 'Member updated successfully');
    assert.deepEqual(capturedFilter, {
      _id: memberId,
      tenantId,
      businessId,
      deletedAt: null
    });
    assert.deepEqual(capturedUpdate, {
      $set: {
        fullName: 'Updated Member',
        phone: '9876543210',
        email: 'member@example.com',
        gender: 'Female',
        dateOfBirth: null,
        address: 'Updated address',
        emergencyContact: '',
        joiningDate: null,
        status: 'Active',
        notes: ''
      }
    });
    assert.deepEqual(capturedOptions, {
      returnDocument: 'after',
      runValidators: true
    });
  });
}

test('omitted member fields are not included in the MongoDB update', async t => {
  let capturedUpdate;
  t.mock.method(Member, 'findOneAndUpdate', async (_filter, update) => {
    capturedUpdate = update;
    return { _id: 'member-id', fullName: update.$set.fullName };
  });

  const response = createResponse();
  await updateMember({
    params: { id: 'member-id' },
    tenantId: 'tenant-id',
    owner: { businessId: 'business-id' },
    body: { fullName: 'Updated Member' }
  }, response);

  assert.deepEqual(capturedUpdate, { $set: { fullName: 'Updated Member' } });
  assert.equal(response.body.success, true);
});
