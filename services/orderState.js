const isPaymentVerified = (order) =>
  order?.paymentStatus === "Paid" &&
  order?.paymentVerificationStatus === "verified";

module.exports = { isPaymentVerified };
