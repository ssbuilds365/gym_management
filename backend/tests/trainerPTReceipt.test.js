const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createPTReceiptSnapshot,
  serializePTReceiptSnapshot,
  sumNetSuccessfulPTPayments
} = require('../utils/trainerPTReceipt');

const receiptDetails = {
  business: { businessName: 'SS Fitness PT' },
  trainerName: 'Trainer',
  member: { id: 'member-1', fullName: 'Client', phone: '9876543210' },
  plan: { id: 'plan-1', name: 'Training Plan', agreedFeeMinor: 400000 },
  paymentMethod: 'UPI',
  paymentDate: new Date('2026-11-29T10:00:00.000Z'),
  notes: ''
};

test('PT receipt snapshots retain installment totals and status per transaction', () => {
  const first = createPTReceiptSnapshot({
    ...receiptDetails,
    receiptNumber: 'SS-PT-FIRST',
    paymentTransactionId: 'transaction-1',
    receiptDate: receiptDetails.paymentDate,
    previousPaidMinor: 0,
    currentPaymentMinor: 200000,
    transactionReference: 'reference-1'
  });
  const second = createPTReceiptSnapshot({
    ...receiptDetails,
    receiptNumber: 'SS-PT-SECOND',
    paymentTransactionId: 'transaction-2',
    receiptDate: new Date('2026-11-30T10:00:00.000Z'),
    previousPaidMinor: first.payment.totalPaidMinor,
    currentPaymentMinor: 200000,
    transactionReference: 'reference-2'
  });

  assert.deepEqual(
    {
      fee: serializePTReceiptSnapshot(first).plan.agreedFee,
      previous: serializePTReceiptSnapshot(first).payment.previousPaidAmount,
      current: serializePTReceiptSnapshot(first).payment.amountReceived,
      total: serializePTReceiptSnapshot(first).payment.totalCollected,
      balance: serializePTReceiptSnapshot(first).payment.remainingBalance,
      status: serializePTReceiptSnapshot(first).payment.paymentStatus
    },
    {
      fee: 4000,
      previous: 0,
      current: 2000,
      total: 2000,
      balance: 2000,
      status: 'PARTIALLY PAID'
    }
  );
  assert.deepEqual(
    {
      previous: second.payment.previousPaidMinor / 100,
      current: second.payment.currentPaymentMinor / 100,
      total: second.payment.totalPaidMinor / 100,
      balance: second.payment.remainingBalanceMinor / 100,
      status: second.payment.paymentStatus
    },
    {
      previous: 2000,
      current: 2000,
      total: 4000,
      balance: 0,
      status: 'FULLY PAID'
    }
  );

  assert.equal(first.payment.totalPaidMinor, 200000);
  assert.equal(first.payment.remainingBalanceMinor, 200000);
  assert.equal(first.payment.paymentStatus, 'PARTIALLY PAID');
});

test('pending, failed, and cancelled PT payments do not count as successful paid amounts', () => {
  const paidMinor = sumNetSuccessfulPTPayments([
    { status: 'Success', amountMinor: 200000, refunds: [] },
    { status: 'Pending', amountMinor: 100000, refunds: [] },
    { status: 'Failed', amountMinor: 50000, refunds: [] },
    { status: 'Cancelled', amountMinor: 50000, refunds: [] },
    { status: 'Refunded', amountMinor: 30000, refunds: [{ amountMinor: 10000 }] }
  ]);

  assert.equal(paidMinor, 220000);
});
