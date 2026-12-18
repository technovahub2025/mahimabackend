const Notification = require("../model/notificationmodel");
const {
  getCoreMissingConfiguration,
  getWhatsAppConfig,
  getWhatsAppReadiness,
} = require("../config/whatsapp");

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

const formatAmount = (value) => {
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

const getOrderTemplateContext = (order, config) => ({
  orderId: String(order?._id || order?.id || ""),
  customerName: String(order?.customerName || "Customer"),
  phone:
    normalizePhoneNumber(order?.phone, config?.defaultCountryCode) ||
    String(order?.phone || ""),
  email: String(order?.email || ""),
  address: String(order?.address || ""),
  items: formatItems(order?.items),
  totalQuantity: String(Number(order?.totalQuantity) || 0),
  totalAmount: formatAmount(order?.totalAmount),
  paymentStatus: String(order?.paymentStatus || "Pending"),
  orderStatus: String(order?.orderStatus || "Pending"),
  createdAt: order?.createdAt ? new Date(order.createdAt).toISOString() : "",
});

const buildOrderTemplateParameters = (order, config = getWhatsAppConfig()) => {
  const context = getOrderTemplateContext(order, config);

  return config.templateParameters.map((parameter) => ({
    type: "text",
    text: context[parameter] === undefined ? "" : context[parameter],
  }));
};

const buildOrderTemplatePayload = (
  order,
  recipientPhone,
  config = getWhatsAppConfig()
) => ({
  messaging_product: "whatsapp",
  recipient_type: "individual",
  to: recipientPhone,
  type: "template",
  template: {
    name: config.orderTemplateName,
    language: {
      code: config.templateLanguage,
    },
    components: [
      {
        type: "body",
        parameters: buildOrderTemplateParameters(order, config),
      },
    ],
  },
});

const safeErrorMessage = (error) =>
  String(error?.message || error || "Unknown WhatsApp error")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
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
      body: JSON.stringify(buildOrderTemplatePayload(order, recipientPhone, config)),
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
      rawPhone: order?.phone,
      phone: normalizePhoneNumber(order?.phone, config.defaultCountryCode) || "invalid",
    });
  }

  if (config.notifyAdmin) {
    recipients.push({
      type: "admin",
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
      tracking = await createOrGetNotification(model, details);
    } catch (error) {
      summary.failed += 1;
      log(logger, "error", "WhatsApp notification tracking failed", {
        orderId: String(orderId),
        recipientType: recipient.type,
        error: safeErrorMessage(error),
      });
      continue;
    }

    if (!tracking.isNew) {
      summary.duplicate += 1;
      continue;
    }

    const invalidRecipient =
      recipient.phone === "invalid" || recipient.phone === "unconfigured";
    const missingConfiguration = getCoreMissingConfiguration(config);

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
        config,
        fetchImpl,
      });

      await updateNotification(model, details, {
        status: "sent",
        providerMessageId,
        errorMessage: "",
        sentAt: new Date(),
      });
      summary.sent += 1;
      log(logger, "info", "WhatsApp order notification sent", {
        orderId: String(orderId),
        recipientType: recipient.type,
      });
    } catch (error) {
      summary.failed += 1;
      const errorMessage = safeErrorMessage(error);
      await updateNotification(model, details, {
        status: "failed",
        errorMessage,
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
