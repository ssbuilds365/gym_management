const mongoose = require('mongoose');
const config = require('../config/env');
const Business = require('../models/Business');
const FeedbackSettings = require('../models/FeedbackSettings');

const scopeIndexName = 'feedback_settings_account_scope_unique';
const scopeIndexKey = {
  tenantId: 1,
  businessId: 1,
  scopeType: 1,
  scopeId: 1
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

  const indexes = await collection.indexes();
  for (const index of indexes) {
    const entries = Object.entries(index.key || {});
    if (index.unique && entries.length === 1 && entries[0][0] === 'businessId') {
      await collection.dropIndex(index.name);
    }
  }
  await collection.createIndex(scopeIndexKey, {
    name: scopeIndexName,
    unique: true
  });
  console.log(`Feedback settings scopes migrated for ${updates.length} existing record(s).`);
}

migrate()
  .catch(error => {
    console.error('Feedback settings scope migration failed:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
