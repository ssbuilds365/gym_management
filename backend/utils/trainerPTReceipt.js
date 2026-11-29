const { fromMinorUnits } = require('./currency');
const { netPaymentMinor } = require('./trainerFinance');

const sumNetSuccessfulPTPayments = payments => payments
  .filter(payment => ['Success', 'Refunded'].includes(payment.status))
  .reduce((total, payment) => total + netPaymentMinor(payment), 0);

const getPTPaymentStatus = (agreedFeeMinor, paidMinor) => {
  if (paidMinor <= 0) return 'UNPAID';
  if (paidMinor > agreedFeeMinor) return 'OVERPAID';
  return paidMinor === agreedFeeMinor ? 'FULLY PAID' : 'PARTIALLY PAID';
};

const createPTReceiptSnapshot = ({
  receiptNumber,
  paymentTransactionId,
  receiptDate,
  business,
  trainerName,
  member,
  plan,
  previousPaidMinor,
  currentPaymentMinor,
  paymentMethod,
  transactionReference,
  paymentDate,
  notes
}) => {
  const totalPaidMinor = previousPaidMinor + currentPaymentMinor;
  const remainingBalanceMinor = Math.max(0, plan.agreedFeeMinor - totalPaidMinor);

  return {
    version: 1,
    receiptNumber,
    paymentTransactionId: String(paymentTransactionId),
    receiptDate,
    business,
    trainerName,
    member,
    plan,
    payment: {
      transactionReference,
      previousPaidMinor,
      currentPaymentMinor,
      totalPaidMinor,
      remainingBalanceMinor,
      paymentMethod,
      paymentDate,
      paymentStatus: getPTPaymentStatus(plan.agreedFeeMinor, totalPaidMinor),
      notes
    }
  };
};

const serializePTReceiptSnapshot = snapshot => ({
  receiptNumber: snapshot.receiptNumber,
  paymentTransactionId: snapshot.paymentTransactionId,
  receiptDate: snapshot.receiptDate,
  business: snapshot.business,
  trainerName: snapshot.trainerName,
  member: snapshot.member,
  plan: {
    id: snapshot.plan.id,
    name: snapshot.plan.name,
    agreedFee: fromMinorUnits(snapshot.plan.agreedFeeMinor)
  },
  payment: {
    transactionId: snapshot.paymentTransactionId,
    transactionReference: snapshot.payment.transactionReference || '',
    previousPaidAmount: fromMinorUnits(snapshot.payment.previousPaidMinor),
    amountReceived: fromMinorUnits(snapshot.payment.currentPaymentMinor),
    totalCollected: fromMinorUnits(snapshot.payment.totalPaidMinor),
    remainingBalance: fromMinorUnits(snapshot.payment.remainingBalanceMinor),
    paymentMethod: snapshot.payment.paymentMethod,
    paymentDate: snapshot.payment.paymentDate,
    paymentStatus: snapshot.payment.paymentStatus,
    notes: snapshot.payment.notes || ''
  }
});

module.exports = {
  createPTReceiptSnapshot,
  getPTPaymentStatus,
  sumNetSuccessfulPTPayments,
  serializePTReceiptSnapshot
};
