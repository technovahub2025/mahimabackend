const assert = require("node:assert/strict");
const { test } = require("node:test");

const {
  getAllowedOrigins,
  getProductionConfigurationErrors,
  looksLikeTestDatabase,
} = require("./runtime");
const { getWhatsAppConfig, getWhatsAppReadiness } = require("./whatsapp");

const productionEnvironment = (overrides = {}) => ({
  NODE_ENV: "production",
  MONGO_URI: "mongodb://localhost:27017/mahimy_production",
  JWT_SECRET: "configured",
  CART_SESSION_SECRET: "configured",
  ADMIN_LOGIN_EMAIL: "admin@example.com",
  ADMIN_LOGIN_PASSWORD: "configured",
  RAZORPAY_KEY_ID: "rzp_live_configured",
  RAZORPAY_KEY_SECRET: "configured",
  RAZORPAY_WEBHOOK_SECRET: "configured",
  FRONTEND_ORIGINS: "https://mahimy.example",
  EMAIL_ENABLED: "false",
  WHATSAPP_ENABLED: "true",
  WHATSAPP_ACCESS_TOKEN: "configured",
  WHATSAPP_PHONE_NUMBER_ID: "configured",
  WHATSAPP_API_VERSION: "v22.0",
  WHATSAPP_CUSTOMER_TEMPLATE_NAME: "mahimy_order_confirmation",
  WHATSAPP_ADMIN_TEMPLATE_NAME: "mahimy_admin_order_alert",
  WHATSAPP_TEMPLATE_PARAMETER_FORMAT: "NAMED",
  WHATSAPP_TEMPLATE_LANGUAGE: "en_US",
  WHATSAPP_TEMPLATE_APPROVED: "true",
  WHATSAPP_ADMIN_PHONE_NUMBER: "919111111111",
  WHATSAPP_NOTIFY_CUSTOMER: "true",
  WHATSAPP_NOTIFY_ADMIN: "true",
  ...overrides,
});

test("production configuration rejects test databases and test Razorpay keys", () => {
  const errors = getProductionConfigurationErrors({
    NODE_ENV: "production",
    MONGO_URI: "mongodb://localhost:27017/mahimy_test",
    JWT_SECRET: "configured",
    CART_SESSION_SECRET: "configured",
    ADMIN_LOGIN_EMAIL: "admin@example.com",
    ADMIN_LOGIN_PASSWORD: "configured",
    RAZORPAY_KEY_ID: "rzp_test_configured",
    RAZORPAY_KEY_SECRET: "configured",
    RAZORPAY_WEBHOOK_SECRET: "configured",
    FRONTEND_ORIGINS: "https://mahimy.example",
    EMAIL_ENABLED: "false",
    WHATSAPP_ENABLED: "false",
  });

  assert.ok(errors.some((error) => error.includes("test or development database")));
  assert.ok(errors.some((error) => error.includes("live-mode key")));
  assert.equal(looksLikeTestDatabase("mahimy_test"), true);
});

test("production email configuration requires Resend instead of SMTP credentials", () => {
  const errors = getProductionConfigurationErrors(productionEnvironment({
    EMAIL_ENABLED: "true",
    ADMIN_EMAIL: "admin@example.com",
    RESEND_API_KEY: "",
  }));

  assert.ok(errors.includes("RESEND_API_KEY is required"));
  assert.equal(errors.some((error) => error.includes("MAIL_USER")), false);
  assert.equal(errors.some((error) => error.includes("MAIL_PASS")), false);
});

test("development CORS defaults are localhost-only when no origins are configured", () => {
  assert.deepEqual(getAllowedOrigins({ NODE_ENV: "development" }), [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
  ]);
});

test("customer-only WhatsApp production configuration does not require admin settings", () => {
  const env = productionEnvironment({
    WHATSAPP_NOTIFY_ADMIN: "false",
    WHATSAPP_ADMIN_TEMPLATE_NAME: "",
    WHATSAPP_ADMIN_PHONE_NUMBER: "",
  });
  const errors = getProductionConfigurationErrors(env);
  const readiness = getWhatsAppReadiness(getWhatsAppConfig(env));

  assert.equal(readiness.ready, true);
  assert.equal(errors.some((error) => error.includes("WHATSAPP_ADMIN_TEMPLATE_NAME")), false);
  assert.equal(errors.some((error) => error.includes("WHATSAPP_ADMIN_PHONE_NUMBER")), false);
});

test("admin-only WhatsApp production configuration does not require the customer template", () => {
  const env = productionEnvironment({
    WHATSAPP_NOTIFY_CUSTOMER: "false",
    WHATSAPP_CUSTOMER_TEMPLATE_NAME: "",
  });
  const errors = getProductionConfigurationErrors(env);
  const readiness = getWhatsAppReadiness(getWhatsAppConfig(env));

  assert.equal(readiness.ready, true);
  assert.equal(errors.some((error) => error.includes("WHATSAPP_CUSTOMER_TEMPLATE_NAME")), false);
});

test("both enabled WhatsApp production recipients require complete configuration", () => {
  const errors = getProductionConfigurationErrors(productionEnvironment());
  const whatsappErrors = errors.filter((error) => error.startsWith("WHATSAPP_"));

  assert.deepEqual(whatsappErrors, []);
});

test("production rejects positional WhatsApp template parameters", () => {
  const errors = getProductionConfigurationErrors(
    productionEnvironment({ WHATSAPP_TEMPLATE_PARAMETER_FORMAT: "POSITIONAL" })
  );

  assert.ok(errors.some((error) => error.includes("WHATSAPP_TEMPLATE_PARAMETER_FORMAT=NAMED")));
});

test("production still rejects hello_world for an enabled recipient", () => {
  const errors = getProductionConfigurationErrors(
    productionEnvironment({ WHATSAPP_CUSTOMER_TEMPLATE_NAME: "hello_world" })
  );

  assert.ok(errors.some((error) => error.includes("hello_world is test-only")));
});

test("WhatsApp disabled requires no WhatsApp credentials or templates", () => {
  const env = productionEnvironment({
    WHATSAPP_ENABLED: "false",
    WHATSAPP_ACCESS_TOKEN: "",
    WHATSAPP_PHONE_NUMBER_ID: "",
    WHATSAPP_API_VERSION: "",
    WHATSAPP_CUSTOMER_TEMPLATE_NAME: "",
    WHATSAPP_ADMIN_TEMPLATE_NAME: "",
    WHATSAPP_TEMPLATE_PARAMETER_FORMAT: "",
    WHATSAPP_TEMPLATE_LANGUAGE: "",
    WHATSAPP_ADMIN_PHONE_NUMBER: "",
    WHATSAPP_TEMPLATE_APPROVED: "false",
  });
  const errors = getProductionConfigurationErrors(env);
  const readiness = getWhatsAppReadiness(getWhatsAppConfig(env));

  assert.equal(readiness.status, "disabled");
  assert.deepEqual(errors.filter((error) => error.startsWith("WHATSAPP_")), []);
});
