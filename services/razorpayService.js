const crypto = require("crypto");
const {
  getRazorpayConfig,
  getRazorpayMissingConfiguration,
} = require("../config/razorpay");

const safeErrorMessage = (error) =>
  String(error?.message || error || "Unknown Razorpay error")
    .replace(/Basic\s+\S+/gi, "Basic [redacted]")
    .slice(0, 1000);

const timingSafeEqualHex = (expectedHex, suppliedHex) => {
  if (!/^[0-9a-f]+$/i.test(expectedHex || "") || !/^[0-9a-f]+$/i.test(suppliedHex || "")) {
    return false;
  }

  const expected = Buffer.from(expectedHex, "hex");
  const supplied = Buffer.from(suppliedHex, "hex");
  return expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied);
};

const verifyCheckoutSignature = ({ razorpayOrderId, razorpayPaymentId, signature, keySecret }) => {
  if (!razorpayOrderId || !razorpayPaymentId || !signature || !keySecret) return false;
  const expected = crypto
    .createHmac("sha256", keySecret)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest("hex");
  return timingSafeEqualHex(expected, signature);
};

const verifyWebhookSignature = ({ rawBody, signature, webhookSecret }) => {
  if (!rawBody || !signature || !webhookSecret) return false;
  const expected = crypto.createHmac("sha256", webhookSecret).update(rawBody).digest("hex");
  return timingSafeEqualHex(expected, signature);
};

const requestRazorpay = async ({ method, path, body, config, fetchImpl = globalThis.fetch }) => {
  const missing = getRazorpayMissingConfiguration(config);
  if (missing.length > 0) {
    throw new Error(`Razorpay configuration required: ${missing.join(", ")}`);
  }
  if (typeof fetchImpl !== "function") throw new Error("Server fetch is unavailable");

  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timeout = setTimeout(() => controller?.abort(), config.requestTimeoutMs);
  const url = `${config.apiBaseUrl.replace(/\/$/, "")}${path}`;
  const auth = Buffer.from(`${config.keyId}:${config.keySecret}`).toString("base64");

  try {
    const response = await fetchImpl(url, {
      method,
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      ...(controller ? { signal: controller.signal } : {}),
    });
    let responseBody = null;
    try {
      responseBody = await response.json();
    } catch {
      responseBody = null;
    }
    if (!response.ok) {
      throw new Error(
        `Razorpay API returned HTTP ${response.status}${
          responseBody?.error?.description ? `: ${responseBody.error.description}` : ""
        }`
      );
    }
    return responseBody;
  } finally {
    clearTimeout(timeout);
  }
};

const createRazorpayOrder = async ({
  amount,
  currency,
  receipt,
  notes,
  config = getRazorpayConfig(),
  fetchImpl = globalThis.fetch,
}) =>
  requestRazorpay({
    method: "POST",
    path: "/orders",
    body: { amount, currency, receipt, notes },
    config,
    fetchImpl,
  });

const getRazorpayPayment = async ({
  paymentId,
  config = getRazorpayConfig(),
  fetchImpl = globalThis.fetch,
}) => {
  if (!paymentId) throw new Error("Razorpay payment id is required");
  return requestRazorpay({
    method: "GET",
    path: `/payments/${encodeURIComponent(paymentId)}`,
    config,
    fetchImpl,
  });
};

const createRazorpayClient = ({ env = process.env, fetchImpl = globalThis.fetch } = {}) => {
  const config = getRazorpayConfig(env);
  return {
    config,
    createOrder: (options) => createRazorpayOrder({ ...options, config, fetchImpl }),
    getPayment: (paymentId) => getRazorpayPayment({ paymentId, config, fetchImpl }),
    verifyCheckoutSignature: (options) =>
      verifyCheckoutSignature({ ...options, keySecret: config.keySecret }),
    verifyWebhookSignature: (options) =>
      verifyWebhookSignature({ ...options, webhookSecret: config.webhookSecret }),
  };
};

module.exports = {
  createRazorpayClient,
  createRazorpayOrder,
  getRazorpayPayment,
  safeErrorMessage,
  verifyCheckoutSignature,
  verifyWebhookSignature,
};
