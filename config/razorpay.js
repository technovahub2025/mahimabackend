const trimValue = (value) => String(value || "").trim();

const getRazorpayConfig = (env = process.env) => ({
  keyId: trimValue(env.RAZORPAY_KEY_ID),
  keySecret: trimValue(env.RAZORPAY_KEY_SECRET),
  webhookSecret: trimValue(env.RAZORPAY_WEBHOOK_SECRET),
  apiBaseUrl: trimValue(env.RAZORPAY_API_BASE_URL) || "https://api.razorpay.com/v1",
  currency: trimValue(env.RAZORPAY_CURRENCY) || "INR",
  requestTimeoutMs: Number(env.RAZORPAY_REQUEST_TIMEOUT_MS) || 10000,
});

const getRazorpayMissingConfiguration = (
  config = getRazorpayConfig(),
  { webhook = false } = {}
) => {
  const missing = [];

  if (!config.keyId) missing.push("RAZORPAY_KEY_ID");
  if (!config.keySecret) missing.push("RAZORPAY_KEY_SECRET");
  if (webhook && !config.webhookSecret) missing.push("RAZORPAY_WEBHOOK_SECRET");

  return missing;
};

module.exports = {
  getRazorpayConfig,
  getRazorpayMissingConfiguration,
};
