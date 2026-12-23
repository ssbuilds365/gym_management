const test = require('node:test');
const assert = require('node:assert/strict');
const Business = require('../models/Business');
const PersonalNote = require('../models/PersonalNote');
const {
  createNote,
  updateNote
} = require('../controllers/personalTrainerController');

const tenantId = '507f1f77bcf86cd799439011';
const businessId = '507f1f77bcf86cd799439012';
const ownerId = '507f1f77bcf86cd799439013';
const noteId = '507f1f77bcf86cd799439014';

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

const request = (body = {}, params = {}) => ({
  tenantId,
  owner: { _id: ownerId, businessId },
  body,
  params
});

const mockBusiness = (t, businessType = 'Gym') => t.mock.method(Business, 'findById', id => {
  assert.equal(String(id), tenantId);
  return {
    select() {
      return this;
    },
    lean: async () => ({ _id: tenantId, businessType })
  };
});

const updateOwnedNote = async (t, businessType) => {
  mockBusiness(t, businessType);
  let updateScope;
  let saved = false;
  const note = {
    _id: noteId,
    tenantId,
    businessId,
    ownerId,
    title: 'Old title',
    content: 'Old content',
    archived: false,
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    async save() {
      saved = true;
      this.updatedAt = new Date('2026-12-23T00:00:00.000Z');
    }
  };
  t.mock.method(PersonalNote, 'findOne', query => {
    updateScope = query;
    return note;
  });

  const res = response();
  await updateNote(request({
    title: '  New title  ',
    content: 'First line\n\n- A list item\n',
    tenantId: 'another-tenant',
    businessId: 'another-business',
    ownerId: 'another-owner',
    archived: true
  }, { id: noteId }), res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(updateScope, { _id: noteId, tenantId, businessId, ownerId });
  assert.equal(saved, true);
  assert.equal(note.title, 'New title');
  assert.equal(note.content, 'First line\n\n- A list item\n');
  assert.equal(note.archived, false);
  assert.equal(note.updatedAt.toISOString(), '2026-12-23T00:00:00.000Z');
  assert.equal(res.body.note.content, note.content);
};

test('Gym Owner notes can be updated only within the authenticated owner and tenant scope', async t => {
  await updateOwnedNote(t, 'Gym');
});

test('Personal Trainer notes remain editable through the same protected API', async t => {
  await updateOwnedNote(t, 'Personal Trainer');
});

test('note updates reject invalid values before reading or saving a note', async t => {
  mockBusiness(t);
  const findNote = t.mock.method(PersonalNote, 'findOne', () => {
    throw new Error('Invalid note values must be rejected before database lookup');
  });
  const res = response();

  await updateNote(request({ title: 42, content: 'Valid' }, { id: noteId }), res);

  assert.equal(res.statusCode, 400);
  assert.equal(findNote.mock.calls.length, 0);
});

test('note updates return not found when the authenticated owner does not own the note', async t => {
  mockBusiness(t);
  let scope;
  t.mock.method(PersonalNote, 'findOne', async query => {
    scope = query;
    return null;
  });
  const res = response();

  await updateNote(request({ content: 'Changed content' }, { id: noteId }), res);

  assert.equal(res.statusCode, 404);
  assert.deepEqual(scope, { _id: noteId, tenantId, businessId, ownerId });
});

test('note creation stores the exact submitted line breaks for a Personal Trainer', async t => {
  mockBusiness(t, 'Personal Trainer');
  let created;
  t.mock.method(PersonalNote, 'create', async value => {
    created = value;
    return { ...value, _id: noteId };
  });
  const content = 'First paragraph.\n\n1. First item\n2. Second item\n';
  const res = response();

  await createNote(request({ title: 'Plan', content }), res);

  assert.equal(res.statusCode, 201);
  assert.deepEqual(created, {
    tenantId,
    businessId,
    ownerId,
    title: 'Plan',
    content
  });
  assert.equal(res.body.note.content, content);
});
