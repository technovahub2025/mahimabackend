const nodemailer = require("nodemailer");
const Notification = require("../model/notificationmodel");
const { getEmailConfig, getEmailMissingConfiguration } = require("../config/email");
const {
  claimNotification,
  safeErrorMessage,
  updateNotification,
} = require("./notificationTracking");
const { isPaymentVerified } = require("./orderState");
const { getPublicOrderNumber } = require("./publicOrderNumberService");

const CHANNEL = "email";

const log = (logger, level, message, details) => {
  const method = typeof logger?.[level] === "function" ? logger[level] : logger?.log;
  if (typeof method === "function") method.call(logger, message, details);
};

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

const normalizeEmail = (value) => {
  const email = String(value || "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
};

const formatAmount = (value) => {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount.toFixed(2) : "0.00";
};

const getOrderRows = (order) =>
  (Array.isArray(order?.items) ? order.items : [])
    .map((item) => ({
      name: String(item?.name || "Item"),
      quantity: Number(item?.quantity) || 0,
      price: formatAmount(item?.price),
      total: formatAmount(item?.total),
    }));

const buildOrderEmailContent = (order, recipientType = "customer") => {
  const rows = getOrderRows(order);
  const publicOrderNumber = getPublicOrderNumber(order);
  const subject =
    recipientType === "admin"
      ? "New Order Received"
      : `Order confirmation ${publicOrderNumber}`;
  const greeting = recipientType === "admin" ? "New Order Received" : `Hi ${order?.customerName || "Customer"}`;
  const rowsHtml = rows
    .map(
      (row) =>
        `<tr><td style="padding:8px;border-bottom:1px solid #eee">${escapeHtml(row.name)}</td><td style="padding:8px;border-bottom:1px solid #eee;text-align:center">${row.quantity}</td><td style="padding:8px;border-bottom:1px solid #eee;text-align:right">Rs. ${row.price}</td><td style="padding:8px;border-bottom:1px solid #eee;text-align:right">Rs. ${row.total}</td></tr>`
    )
    .join("");
  const itemLines = rows
    .map((row) => `${row.name} x ${row.quantity} - Rs. ${row.total}`)
    .join("\n");
  const adminDetails =
    recipientType === "admin"
      ? `\nCustomer phone: ${order?.phone || "N/A"}\nCustomer email: ${order?.email || "N/A"}\nAddress: ${order?.address || "N/A"}`
      : "";

  const text = `${greeting}\n\nOrder Number: ${publicOrderNumber}\n${itemLines}\n\nTotal: Rs. ${formatAmount(order?.totalAmount)}\nPayment status: ${order?.paymentStatus || "Pending"}\nOrder status: ${order?.orderStatus || "Pending"}${adminDetails}`;
  const html = `<!doctype html><html><body style="margin:0;background:#f6f3ed;font-family:Arial,sans-serif;color:#24352e"><div style="max-width:680px;margin:24px auto;background:#fff;padding:28px;border-radius:12px"><h1 style="margin-top:0;color:#174f3e">${escapeHtml(greeting)}</h1><p>Order Number: <strong>${escapeHtml(publicOrderNumber)}</strong></p><table style="width:100%;border-collapse:collapse"><thead><tr><th style="padding:8px;text-align:left">Product</th><th style="padding:8px">Qty</th><th style="padding:8px;text-align:right">Price</th><th style="padding:8px;text-align:right">Total</th></tr></thead><tbody>${rowsHtml}</tbody></table><p style="font-size:18px;text-align:right"><strong>Total: Rs. ${formatAmount(order?.totalAmount)}</strong></p><p>Payment status: <strong>${escapeHtml(order?.paymentStatus || "Pending")}</strong><br>Order status: <strong>${escapeHtml(order?.orderStatus || "Pending")}</strong></p>${recipientType === "admin" ? `<hr><p><strong>Customer</strong><br>${escapeHtml(order?.customerName || "N/A")}<br>${escapeHtml(order?.phone || "N/A")}<br>${escapeHtml(order?.email || "N/A")}<br>${escapeHtml(order?.address || "N/A")}</p>` : ""}</div></body></html>`;

  return { subject, html, text };
};

const sendOrderEmailNotifications = async (
  order,
  {
    model = Notification,
    transporter,
    env = process.env,
    logger = console,
    retryFailed = false,
  } = {}
) => {
  const summary = { sent: 0, failed: 0, skipped: 0, duplicate: 0 };

  if (!isPaymentVerified(order)) {
    return { ...summary, skipped: 1, reason: "Payment is not verified" };
  }

  const config = getEmailConfig(env);
  const missingConfiguration = getEmailMissingConfiguration(config);
  const recipients = [
    { type: "customer", email: normalizeEmail(order?.email) || "invalid" },
    { type: "admin", email: normalizeEmail(config.adminEmail) || "unconfigured" },
  ];

  let activeTransporter = transporter;
  if (config.enabled && missingConfiguration.length === 0 && !activeTransporter) {
    activeTransporter = nodemailer.createTransport({
      host: config.smtpHost,
      port: config.smtpPort,
      secure: config.smtpSecure,
      auth: { user: config.user, pass: config.password },
      connectionTimeout: config.requestTimeoutMs,
      greetingTimeout: config.requestTimeoutMs,
      socketTimeout: config.requestTimeoutMs,
    });
  }

  for (const recipient of recipients) {
    const details = {
      orderId: order?._id,
      recipientPhone: "",
      recipientEmail: recipient.email,
      recipientType: recipient.type,
      channel: CHANNEL,
    };
    let tracking;

    try {
      tracking = await claimNotification(details, {
        model,
        allowFailedRetry: retryFailed,
      });
    } catch (error) {
      summary.failed += 1;
      log(logger, "error", "Email notification tracking failed", {
        orderId: String(order?._id || ""),
        recipientType: recipient.type,
        error: safeErrorMessage(error),
      });
      continue;
    }

    if (!tracking.claimed) {
      summary.duplicate += 1;
      continue;
    }

    const invalidRecipient = ["invalid", "unconfigured"].includes(recipient.email);
    let errorMessage = "";
    if (!config.enabled) errorMessage = "Email notifications are disabled";
    else if (invalidRecipient) errorMessage = `${recipient.type} email address is missing or invalid`;
    else if (missingConfiguration.length > 0) errorMessage = `Email configuration required: ${missingConfiguration.join(", ")}`;

    if (errorMessage) {
      summary.skipped += 1;
      await updateNotification(details, {
        status: "skipped",
        errorMessage,
        nextRetryAt: null,
      }, { model });
      log(logger, "warn", "Email notification skipped", {
        orderId: String(order?._id || ""),
        recipientType: recipient.type,
        reason: errorMessage,
      });
      continue;
    }

    try {
      const result = await activeTransporter.sendMail({
        from: config.user,
        to: recipient.email,
        ...buildOrderEmailContent(order, recipient.type),
      });
      await updateNotification(details, {
        status: "sent",
        providerMessageId: String(result?.messageId || ""),
        providerAccepted: true,
        errorMessage: "",
        sentAt: new Date(),
        nextRetryAt: null,
      }, { model });
      summary.sent += 1;
      log(logger, "info", "Email notification accepted by SMTP provider", {
        orderId: String(order?._id || ""),
        recipientType: recipient.type,
      });
    } catch (error) {
      const message = safeErrorMessage(error);
      await updateNotification(details, {
        status: "failed",
        providerAccepted: false,
        errorMessage: message,
        nextRetryAt: new Date(Date.now() + 5 * 60 * 1000),
      }, { model });
      summary.failed += 1;
      log(logger, "error", "Email notification failed", {
        orderId: String(order?._id || ""),
        recipientType: recipient.type,
        error: message,
      });
    }
  }

  return summary;
};

module.exports = {
  buildOrderEmailContent,
  escapeHtml,
  normalizeEmail,
  sendOrderEmailNotifications,
};
