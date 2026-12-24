const test = require('node:test');
const assert = require('node:assert/strict');
const { ensureScopeIndex } = require('../scripts/migrateFeedbackSettingsScopes');

const scopeKey = {
  tenantId: 1,
  businessId: 1,
  scopeType: 1,
  scopeId: 1
};

const makeCollection = initialIndexes => {
  const indexes = [...initialIndexes];
  const createdIndexes = [];
  return {
    indexes: async () => indexes,
    createIndex: async (key, options) => {
      createdIndexes.push({ key, options });
      indexes.push({ key, name: options.name, unique: options.unique });
      return options.name;
    },
    createdIndexes
  };
};

test('reuses the existing generated-name unique scope index', async () => {
  const collection = makeCollection([{
    key: scopeKey,
    name: 'tenantId_1_businessId_1_scopeType_1_scopeId_1',
    unique: true
  }]);

  const indexName = await ensureScopeIndex(collection);

  assert.equal(indexName, 'tenantId_1_businessId_1_scopeType_1_scopeId_1');
  assert.deepEqual(collection.createdIndexes, []);
});

test('reuses a compatible scope index regardless of its name', async () => {
  const collection = makeCollection([{
    key: scopeKey,
    name: 'existing_account_scope_unique',
    unique: true
  }]);

  const indexName = await ensureScopeIndex(collection);

  assert.equal(indexName, 'existing_account_scope_unique');
  assert.deepEqual(collection.createdIndexes, []);
});

test('creates the scope index when missing and is safe to rerun', async () => {
  const collection = makeCollection([]);

  const firstName = await ensureScopeIndex(collection);
  const secondName = await ensureScopeIndex(collection);

  assert.equal(firstName, 'tenantId_1_businessId_1_scopeType_1_scopeId_1');
  assert.equal(secondName, firstName);
  assert.equal(collection.createdIndexes.length, 1);
  assert.deepEqual(collection.createdIndexes[0], {
    key: scopeKey,
    options: {
      name: 'tenantId_1_businessId_1_scopeType_1_scopeId_1',
      unique: true
    }
  });
});

test('reports an incompatible existing index without changing indexes', async () => {
  const collection = makeCollection([{
    key: scopeKey,
    name: 'scope_index_non_unique',
    unique: false
  }]);

  await assert.rejects(
    ensureScopeIndex(collection),
    /scope_index_non_unique.*unique=false/
  );
  assert.deepEqual(collection.createdIndexes, []);
});

test('reports indexes with partial constraints instead of treating them as compatible', async () => {
  const collection = makeCollection([{
    key: scopeKey,
    name: 'scope_index_partial',
    unique: true,
    partialFilterExpression: { active: true }
  }]);

  await assert.rejects(
    ensureScopeIndex(collection),
    /scope_index_partial.*partialFilterExpression is set/
  );
  assert.deepEqual(collection.createdIndexes, []);
});

test('reports a matching field set with a different key order', async () => {
  const collection = makeCollection([{
    key: {
      businessId: 1,
      tenantId: 1,
      scopeType: 1,
      scopeId: 1
    },
    name: 'scope_index_wrong_order',
    unique: true
  }]);

  await assert.rejects(
    ensureScopeIndex(collection),
    /scope_index_wrong_order.*expected/
  );
  assert.deepEqual(collection.createdIndexes, []);
});
