const mongoose = require('mongoose');
const config = require('../config/env');
const Business = require('../models/Business');
const FeedbackSettings = require('../models/FeedbackSettings');

const scopeIndexName = 'tenantId_1_businessId_1_scopeType_1_scopeId_1';
const scopeIndexKey = {
  tenantId: 1,
  businessId: 1,
  scopeType: 1,
  scopeId: 1
};
const scopeIndexEntries = Object.entries(scopeIndexKey);

const sameKeyPattern = index => {
  const entries = Object.entries(index.key || {});
  return entries.length === scopeIndexEntries.length &&
    entries.every(([field, direction], indexPosition) =>
      field === scopeIndexEntries[indexPosition][0] &&
      direction === scopeIndexEntries[indexPosition][1]
    );
};

const sameKeyFields = index => {
  const fields = Object.keys(index.key || {});
  return fields.length === scopeIndexEntries.length &&
    scopeIndexEntries.every(([field]) => fields.includes(field));
};

const assertCompatibleScopeIndex = index => {
  const incompatibleOptions = [];
  if (index.unique !== true) incompatibleOptions.push(`unique=${index.unique === undefined ? 'unset' : index.unique}`);
  if (index.sparse === true) incompatibleOptions.push('sparse=true');
  if (index.partialFilterExpression) incompatibleOptions.push('partialFilterExpression is set');
  if (index.expireAfterSeconds !== undefined) incompatibleOptions.push('expireAfterSeconds is set');
  if (index.collation && index.collation.locale !== 'simple') {
    incompatibleOptions.push(`collation=${JSON.stringify(index.collation)}`);
  }
  if (incompatibleOptions.length) {
    throw new Error(
      `Feedback settings index conflict: existing index "${index.name}" has key ` +
      `${JSON.stringify(index.key)} and incompatible options (${incompatibleOptions.join(', ')}). ` +
      `Expected a unique, non-sparse index without a partial filter or non-simple collation. ` +
      'No index was dropped or renamed.'
    );
  }
  return index.name;
};

const ensureScopeIndex = async collection => {
  const indexes = await collection.indexes();
  const matchingIndexes = indexes.filter(sameKeyPattern);

  if (matchingIndexes.length > 1) {
    throw new Error(
      `Feedback settings index conflict: found multiple indexes for key ${JSON.stringify(scopeIndexKey)}. ` +
      'No index was dropped or renamed.'
    );
  }
  if (matchingIndexes.length === 1) {
    return assertCompatibleScopeIndex(matchingIndexes[0]);
  }

  const reorderedIndex = indexes.find(sameKeyFields);
  if (reorderedIndex) {
    throw new Error(
      `Feedback settings index conflict: existing index "${reorderedIndex.name}" has key ` +
      `${JSON.stringify(reorderedIndex.key)}; expected ${JSON.stringify(scopeIndexKey)}. ` +
      'No index was dropped or renamed.'
    );
  }

  try {
    return await collection.createIndex(scopeIndexKey, {
      name: scopeIndexName,
      unique: true
    });
  } catch (createError) {
    const refreshedIndexes = await collection.indexes();
    const concurrentlyCreatedIndex = refreshedIndexes.find(sameKeyPattern);
    if (concurrentlyCreatedIndex) {
      return assertCompatibleScopeIndex(concurrentlyCreatedIndex);
    }
    throw createError;
  }
};

async function migrate() {
  await mongoose.connect(config.mongodbUri, { autoIndex: false });
  const collection = mongoose.connection.db.collection(FeedbackSettings.collection.name);
  const settings = await collection.find({
    $or: [
      { scopeType: { $exists: false } },
      { scopeId: { $exists: false } }
    ]
  }).toArray();
  const tenantIds = [...new Set(settings.map(item => String(item.tenantId)))];
  const businesses = await Business.find({ _id: { $in: tenantIds } })
    .select('_id businessType')
    .lean();
  const businessById = new Map(businesses.map(item => [String(item._id), item]));
  const updates = settings.map(item => {
    const business = businessById.get(String(item.tenantId));
    if (!business) {
      throw new Error(`Feedback settings ${item._id} reference a missing business.`);
    }
    const scopeType = item.scopeType ||
      (business.businessType === 'Personal Trainer' ? 'trainer' : 'business');
    const scopeId = item.scopeId ||
      (scopeType === 'trainer' ? item.createdBy : item.businessId);
    if (!scopeId) {
      throw new Error(`Feedback settings ${item._id} do not have an account scope owner.`);
    }
    return {
      updateOne: {
        filter: { _id: item._id },
        update: { $set: { scopeType, scopeId } }
      }
    };
  });
  if (updates.length) await collection.bulkWrite(updates);

  const indexName = await ensureScopeIndex(collection);
  console.log(
    `Feedback settings scopes migrated for ${updates.length} existing record(s); ` +
    `using unique index "${indexName}".`
  );
}

if (require.main === module) {
  migrate()
    .catch(error => {
      console.error('Feedback settings scope migration failed:', error.message);
      process.exitCode = 1;
    })
    .finally(async () => {
      await mongoose.disconnect();
    });
}

module.exports = { ensureScopeIndex };
