const { getRazorpayConfig } = require("./razorpay");
const { getEmailConfig } = require("./email");
const { getWhatsAppConfig } = require("./whatsapp");

const trimValue = (value) => String(value || "").trim();

const isProduction = (env = process.env) =>
  trimValue(env.NODE_ENV).toLowerCase() === "production";

const getAllowedOrigins = (env = process.env) => {
  const configured = trimValue(env.FRONTEND_ORIGINS)
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (isProduction(env)) return configured;

  return Array.from(new Set([
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    ...configured,
  ]));
};

const getMongoDatabaseName = (connectionString) => {
  try {
    const parsed = new URL(String(connectionString || ""));
    const pathName = decodeURIComponent(parsed.pathname || "").replace(/^\/+/, "");
    if (pathName) return pathName;
    const query = new URLSearchParams(parsed.search || "");
    return query.get("dbName") || "";
  } catch {
    return "";
  }
};

const looksLikeTestDatabase = (databaseName) =>
  /(^|[-_])(test|testing|staging|stage|dev|development|sandbox)([-_]|$)/i.test(
    String(databaseName || "")
  );

const getProductionConfigurationErrors = (env = process.env) => {
  if (!isProduction(env)) return [];

  const errors = [];
  const requireValue = (name) => {
    if (!trimValue(env[name])) errors.push(`${name} is required`);
  };

  requireValue("MONGO_URI");
  requireValue("JWT_SECRET");
  requireValue("CART_SESSION_SECRET");
  requireValue("ADMIN_LOGIN_EMAIL");
  requireValue("ADMIN_LOGIN_PASSWORD");

  const databaseName = getMongoDatabaseName(env.MONGO_URI);
  if (!databaseName) {
    errors.push("MONGO_URI must explicitly name the production database");
  } else if (looksLikeTestDatabase(databaseName)) {
    errors.push("MONGO_URI must not target a test or development database");
  }

  const razorpay = getRazorpayConfig(env);
  if (!/^rzp_live_/i.test(razorpay.keyId)) {
    errors.push("RAZORPAY_KEY_ID must be a live-mode key in production");
  }
  requireValue("RAZORPAY_KEY_SECRET");
  requireValue("RAZORPAY_WEBHOOK_SECRET");

  const email = getEmailConfig(env);
  if (email.enabled) {
    requireValue("MAIL_USER");
    requireValue("MAIL_PASS");
    requireValue("ADMIN_EMAIL");
  }

  const whatsapp = getWhatsAppConfig(env);
  if (whatsapp.enabled) {
    requireValue("WHATSAPP_ACCESS_TOKEN");
    requireValue("WHATSAPP_PHONE_NUMBER_ID");
    requireValue("WHATSAPP_API_VERSION");
    requireValue("WHATSAPP_TEMPLATE_LANGUAGE");
    if (trimValue(env.WHATSAPP_TEMPLATE_PARAMETER_FORMAT).toUpperCase() !== "NAMED") {
      errors.push("WHATSAPP_TEMPLATE_PARAMETER_FORMAT=NAMED is required in production");
    }

    if (whatsapp.notifyCustomer) {
      requireValue("WHATSAPP_CUSTOMER_TEMPLATE_NAME");
    }
    if (whatsapp.notifyAdmin) {
      requireValue("WHATSAPP_ADMIN_TEMPLATE_NAME");
      requireValue("WHATSAPP_ADMIN_PHONE_NUMBER");
    }

    const activeTemplateNames = [
      whatsapp.notifyCustomer ? whatsapp.customerTemplateName : "",
      whatsapp.notifyAdmin ? whatsapp.adminTemplateName : "",
    ];
    if (activeTemplateNames.some((name) => name === "hello_world")) {
      errors.push("hello_world is test-only and cannot be used as a production order template");
    }
    if (!whatsapp.templateApproved) {
      errors.push("WHATSAPP_TEMPLATE_APPROVED=true is required in production");
    }
  }

  const origins = getAllowedOrigins(env);
  if (origins.length === 0) {
    errors.push("FRONTEND_ORIGINS must contain at least one production origin");
  } else if (origins.some((origin) => !/^https:\/\//i.test(origin))) {
    errors.push("FRONTEND_ORIGINS must contain only HTTPS origins in production");
  }

  return errors;
};

module.exports = {
  getAllowedOrigins,
  getMongoDatabaseName,
  getProductionConfigurationErrors,
  isProduction,
  looksLikeTestDatabase,
};
