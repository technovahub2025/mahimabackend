const toBoolean = (value, fallback) => {
  if (value === undefined || value === null || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
};

const trimValue = (value) => String(value || "").trim();

const getEmailConfig = (env = process.env) => ({
  enabled: toBoolean(env.EMAIL_ENABLED, true),
  apiKey: trimValue(env.RESEND_API_KEY),
  fromAddress: "orders@mahimyfoods.com",
  adminEmail: trimValue(env.ADMIN_EMAIL),
});

const getEmailMissingConfiguration = (config = getEmailConfig()) => {
  const missing = [];
  if (!config.apiKey) missing.push("RESEND_API_KEY");
  return missing;
};

module.exports = {
  getEmailConfig,
  getEmailMissingConfiguration,
};
