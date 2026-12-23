const Notification = require("../model/notificationmodel");
const {
  getCoreMissingConfiguration,
  getWhatsAppConfig,
  getWhatsAppReadiness,
} = require("../config/whatsapp");
const { claimNotification } = require("./notificationTracking");
const { isPaymentVerified } = require("./orderState");
const { getPublicOrderNumber } = require("./publicOrderNumberService");

const CHANNEL = "whatsapp";

const checkWhatsAppConfiguration = (env = process.env) =>
  getWhatsAppReadiness(getWhatsAppConfig(env));

const log = (logger, level, message, details) => {
  const method = typeof logger?.[level] === "function" ? logger[level] : logger?.log;

  if (typeof method === "function") {
    method.call(logger, message, details);
  }
};

const normalizePhoneNumber = (value, defaultCountryCode = "91") => {
  if (value === undefined || value === null) {
    return null;
  }

  const input = String(value).trim();

  if (!input || !/^[+\d\s()./-]+$/.test(input)) {
    return null;
  }

  let digits = input.replace(/\D/g, "");

  if (input.startsWith("00")) {
    digits = digits.slice(2);
  }

  if (input.startsWith("+") && !digits) {
    return null;
  }

  if (digits.startsWith("0")) {
    digits = digits.replace(/^0+/, "");
  }

  if (digits.length === 10 && /^\d{1,4}$/.test(defaultCountryCode)) {
    digits = `${defaultCountryCode}${digits}`;
  }

  if (digits.length < 8 || digits.length > 15) {
    return null;
  }

  return digits;
};

/* Unused legacy formatter retained only as a comment for compatibility history.
const formatUnusedAmount = (value) => {
  const amount = Number(value);
  return Number.isFinite(amount) ? `₹${amount.toFixed(2)}` : "₹0.00";
};

*/
const formatAmount = (value) => {
  const amount = Number(value);
  return Number.isFinite(amount) ? `\u20b9${amount.toFixed(2)}` : "\u20b90.00";
};

const formatLegacyAmount = (value) => {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount.toFixed(2) : "0.00";
};

const formatItems = (items) => {
  if (!Array.isArray(items) || items.length === 0) {
    return "No items";
  }

  return items
    .map((item) => `${String(item?.name || "Item")} x ${Number(item?.quantity) || 0}`)
    .join(", ");
};

const getTotalQuantity = (order) => {
  if (Array.isArray(order?.items) && order.items.length > 0) {
    return order.items.reduce((sum, item) => sum + (Number(item?.quantity) || 0), 0);
  }
  return Number(order?.totalQuantity) || 0;
};

const getVerifiedAmount = (order) => {
  const paymentAmount = Number(order?.paymentAmount);
  return Number.isFinite(paymentAmount) && paymentAmount > 0
    ? paymentAmount / 100
    : order?.totalAmount;
};

const getOrderTemplateContext = (order, config) => ({
  customer_name: String(order?.customerName || "Customer"),
  order_id: getPublicOrderNumber(order),
  order_items: formatItems(order?.items),
  total_quantity: String(getTotalQuantity(order)),
  total_amount: formatAmount(getVerifiedAmount(order)),
  payment_status: String(order?.paymentStatus || "Pending"),
  order_status: String(order?.orderStatus || "Pending"),
  customer_phone:
    normalizePhoneNumber(order?.phone, config?.defaultCountryCode) ||
    String(order?.phone || "Not provided"),
  delivery_address: String(order?.address || "Not provided"),
  // Legacy aliases are retained for the temporary positional test template.
  customerName: String(order?.customerName || "Customer"),
  orderId: getPublicOrderNumber(order),
  phone:
    normalizePhoneNumber(order?.phone, config?.defaultCountryCode) ||
    String(order?.phone || ""),
  email: String(order?.email || ""),
  address: String(order?.address || ""),
  items: formatItems(order?.items),
  totalQuantity: String(getTotalQuantity(order)),
  totalAmount: formatLegacyAmount(getVerifiedAmount(order)),
  paymentStatus: String(order?.paymentStatus || "Pending"),
  orderStatus: String(order?.orderStatus || "Pending"),
  createdAt: order?.createdAt ? new Date(order.createdAt).toISOString() : "",
});

const getTemplateSettings = (config, recipientType = "customer") => {
  const isAdmin = recipientType === "admin";
  const templateName = (isAdmin ? config.adminTemplateName : config.customerTemplateName) ||
    config.orderTemplateName;
  const parameterNames = (isAdmin
    ? config.adminTemplateParameters
    : config.customerTemplateParameters) || config.templateParameters || [];
  return {
    templateName,
    parameterNames,
    parameterFormat: String(config.templateParameterFormat || "POSITIONAL").toUpperCase(),
  };
};

const buildOrderTemplateParameters = (
  order,
  config = getWhatsAppConfig(),
  recipientType = "customer"
) => {
  const context = getOrderTemplateContext(order, config);
  const settings = getTemplateSettings(config, recipientType);

  return settings.parameterNames.map((parameter) => {
    const result = {
      type: "text",
      text: context[parameter] === undefined ? "" : context[parameter],
    };
    if (settings.parameterFormat === "NAMED") result.parameter_name = parameter;
    return result;
  });
};

const buildOrderTemplatePayload = (
  order,
  recipientPhone,
  config = getWhatsAppConfig(),
  recipientType = "customer"
) => {
  const settings = getTemplateSettings(config, recipientType);
  const isHelloWorldTemplate = settings.templateName === "hello_world";
  const template = {
    name: settings.templateName,
    language: {
      code: isHelloWorldTemplate ? "en_US" : config.templateLanguage,
    },
  };

  if (!isHelloWorldTemplate) {
    template.components = [
      {
        type: "body",
        parameters: buildOrderTemplateParameters(order, config, recipientType),
      },
    ];
  }

  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: recipientPhone,
    type: "template",
    template,
  };
};

const safeErrorMessage = (error) =>
  String(error?.message || error || "Unknown WhatsApp error")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/(access[_-]?token\s*[:=]\s*)\S+/gi, "$1[redacted]")
    .slice(0, 1000);

const getTrackingQuery = (orderId, recipient) => ({
  orderId,
  recipientPhone: recipient.phone,
  recipientType: recipient.type,
  channel: CHANNEL,
});

const createOrGetNotification = async (model, details) => {
  const query = getTrackingQuery(details.orderId, details.recipient);
  const existing = await model.findOne(query);

  if (existing) {
    return { notification: existing, isNew: false };
  }

  try {
    const notification = await model.create({
      ...query,
      status: "pending",
    });

    return { notification, isNew: true };
  } catch (error) {
    if (error?.code !== 11000) {
      throw error;
    }

    const concurrentNotification = await model.findOne(query);

    if (!concurrentNotification) {
      throw error;
    }

    return { notification: concurrentNotification, isNew: false };
  }
};

const updateNotification = async (model, details, update) => {
  await model.updateOne(getTrackingQuery(details.orderId, details.recipient), {
    $set: update,
  });
};

const postTemplateMessage = async ({
  order,
  recipientPhone,
  recipientType,
  config,
  fetchImpl = globalThis.fetch,
}) => {
  if (typeof fetchImpl !== "function") {
    throw new Error("Server fetch is unavailable");
  }

  const controller =
    typeof AbortController === "function" ? new AbortController() : null;
  const timeout = setTimeout(() => controller?.abort(), config.requestTimeoutMs);
  const url = `https://graph.facebook.com/${encodeURIComponent(
    config.apiVersion
  )}/${encodeURIComponent(config.phoneNumberId)}/messages`;

  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(
        buildOrderTemplatePayload(order, recipientPhone, config, recipientType)
      ),
      ...(controller ? { signal: controller.signal } : {}),
    });

    let responseBody = null;
    try {
      responseBody = await response.json();
    } catch {
      responseBody = null;
    }

    if (!response.ok) {
      const providerMessage = responseBody?.error?.message;
      throw new Error(
        `Meta WhatsApp API returned HTTP ${response.status}${
          providerMessage ? `: ${providerMessage}` : ""
        }`
      );
    }

    const providerMessageId = responseBody?.messages?.[0]?.id;

    if (!providerMessageId) {
      throw new Error("Meta WhatsApp API response did not include a message id");
    }

    return providerMessageId;
  } finally {
    clearTimeout(timeout);
  }
};

const getRecipients = (order, config) => {
  const recipients = [];

  if (config.notifyCustomer) {
    recipients.push({
      type: "customer",
      templateType: "customer",
      rawPhone: order?.phone,
      phone: normalizePhoneNumber(order?.phone, config.defaultCountryCode) || "invalid",
    });
  }

  if (config.notifyAdmin) {
    recipients.push({
      type: "admin",
      templateType: "admin",
      rawPhone: config.adminPhoneNumber,
      phone:
        normalizePhoneNumber(config.adminPhoneNumber, config.defaultCountryCode) ||
        "unconfigured",
    });
  }

  return recipients;
};

const sendOrderNotification = async (
  order,
  {
    model = Notification,
    fetchImpl = globalThis.fetch,
    env = process.env,
    logger = console,
    retryFailed = false,
    retrySkipped = false,
  } = {}
) => {
  const config = getWhatsAppConfig(env);
  const readiness = checkWhatsAppConfiguration(env);
  const orderId = order?._id || order?.id;
  const summary = {
    orderId: orderId ? String(orderId) : "",
    attempted: 0,
    sent: 0,
    failed: 0,
    skipped: 0,
    duplicate: 0,
    readiness,
  };

  if (!isPaymentVerified(order)) {
    summary.skipped += 1;
    summary.reason = "Payment is not verified";
    return summary;
  }

  if (!orderId) {
    log(logger, "error", "WhatsApp order notification skipped: order id is missing");
    summary.skipped += 1;
    return summary;
  }

  const recipients = getRecipients(order, config);

  for (const recipient of recipients) {
    const details = { orderId, recipient };
    let tracking;

    try {
      tracking = await claimNotification(
        {
          orderId,
          recipientPhone: recipient.phone,
          recipientEmail: "",
          recipientType: recipient.type,
          channel: CHANNEL,
        },
        {
          model,
          allowFailedRetry: retryFailed,
          allowSkippedRetry: retrySkipped,
        }
      );
    } catch (error) {
      summary.failed += 1;
      log(logger, "error", "WhatsApp notification tracking failed", {
        orderId: String(orderId),
        recipientType: recipient.type,
        error: safeErrorMessage(error),
      });
      continue;
    }

    if (!tracking.claimed) {
      summary.duplicate += 1;
      continue;
    }

    const invalidRecipient =
      recipient.phone === "invalid" || recipient.phone === "unconfigured";
    const missingConfiguration = getCoreMissingConfiguration(config, recipient.templateType);

    if (!config.enabled) {
      summary.skipped += 1;
      await updateNotification(model, details, {
        status: "skipped",
        errorMessage: "WhatsApp notifications are disabled",
      });
      log(logger, "info", "WhatsApp order notification skipped: integration disabled", {
        orderId: String(orderId),
        recipientType: recipient.type,
      });
      continue;
    }

    if (invalidRecipient) {
      summary.skipped += 1;
      await updateNotification(model, details, {
        status: "skipped",
        errorMessage:
          recipient.type === "admin"
            ? "WHATSAPP_ADMIN_PHONE_NUMBER is missing or invalid"
            : "Customer phone number is missing or invalid",
      });
      log(logger, "warn", "WhatsApp order notification skipped: recipient phone is invalid", {
        orderId: String(orderId),
        recipientType: recipient.type,
      });
      continue;
    }

    if (missingConfiguration.length > 0) {
      summary.skipped += 1;
      await updateNotification(model, details, {
        status: "skipped",
        errorMessage: `WhatsApp configuration required: ${missingConfiguration.join(", ")}`,
      });
      log(logger, "warn", "WhatsApp order notification skipped: configuration is incomplete", {
        orderId: String(orderId),
        recipientType: recipient.type,
        missing: missingConfiguration,
      });
      continue;
    }

    summary.attempted += 1;

    try {
      const providerMessageId = await postTemplateMessage({
        order,
        recipientPhone: recipient.phone,
        recipientType: recipient.templateType,
        config,
        fetchImpl,
      });

      await updateNotification(model, details, {
        status: "accepted",
        providerMessageId,
        providerAccepted: true,
        errorMessage: "",
        sentAt: new Date(),
        acceptedAt: new Date(),
        nextRetryAt: null,
      });
      summary.sent += 1;
      log(logger, "info", "WhatsApp order notification accepted by Meta", {
        orderId: String(orderId),
        recipientType: recipient.type,
        providerMessageId,
      });
    } catch (error) {
      summary.failed += 1;
      const errorMessage = safeErrorMessage(error);
      await updateNotification(model, details, {
        status: "failed",
        providerAccepted: false,
        errorMessage,
        nextRetryAt: new Date(Date.now() + 5 * 60 * 1000),
      });
      log(logger, "error", "WhatsApp order notification failed", {
        orderId: String(orderId),
        recipientType: recipient.type,
        error: errorMessage,
      });
    }
  }

  return summary;
};

module.exports = {
  buildOrderTemplateParameters,
  buildOrderTemplatePayload,
  checkWhatsAppConfiguration,
  getOrderTemplateContext,
  normalizePhoneNumber,
  postTemplateMessage,
  sendOrderNotification,
};
