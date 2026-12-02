const mongoose = require('mongoose');
const config = require('../config/env');
const TrainerSession = require('../models/TrainerSession');

const indexName = 'trainer_session_active_client_slot_unique';
const key = {
  tenantId: 1,
  businessId: 1,
  ownerId: 1,
  memberId: 1,
  startAt: 1,
  endAt: 1
};
const partialFilterExpression = { status: 'Scheduled', scheduleId: null };

const isCorrectIndex = index => index.name === indexName
  && index.unique === true
  && JSON.stringify(index.key) === JSON.stringify(key)
  && index.partialFilterExpression?.status === 'Scheduled'
  && index.partialFilterExpression?.scheduleId === null;

async function migrate() {
  await mongoose.connect(config.mongodbUri, { autoIndex: false });
  const collection = mongoose.connection.db.collection(TrainerSession.collection.name);
  const indexes = await collection.indexes();
  if (indexes.some(isCorrectIndex)) {
    console.log('Personal Trainer active-client duplicate index is already correct.');
    return;
  }
  if (indexes.some(index => index.name === indexName)) {
    throw new Error(`Index ${indexName} exists with unexpected options; no index or session data was changed.`);
  }

  const duplicateGroups = await collection.aggregate([
    { $match: { status: 'Scheduled', scheduleId: null } },
    {
      $group: {
        _id: {
          tenantId: '$tenantId',
          businessId: '$businessId',
          ownerId: '$ownerId',
          memberId: '$memberId',
          startAt: '$startAt',
          endAt: '$endAt'
        },
        sessionIds: { $push: '$_id' },
        count: { $sum: 1 }
      }
    },
    { $match: { count: { $gt: 1 } } },
    { $limit: 10 }
  ]).toArray();
  if (duplicateGroups.length) {
    throw new Error(
      `Found ${duplicateGroups.length} duplicate active client time group(s). ` +
      'Resolve them without deleting session history, then rerun the migration.'
    );
  }

  await collection.createIndex(key, {
    name: indexName,
    unique: true,
    partialFilterExpression
  });
  console.log('Personal Trainer active-client duplicate index created. No session records were changed.');
}

migrate()
  .catch(error => {
    console.error('Personal Trainer session index migration failed:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
