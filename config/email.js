const toBoolean = (value, fallback) => {
  if (value === undefined || value === null || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
};

const trimValue = (value) => String(value || "").trim();

const getEmailConfig = (env = process.env) => ({
  enabled: toBoolean(env.EMAIL_ENABLED, true),
  user: trimValue(env.MAIL_USER),
  password: trimValue(env.MAIL_PASS),
  smtpHost: trimValue(env.SMTP_HOST) || "smtp.gmail.com",
  smtpPort: Number(env.SMTP_PORT) || 587,
  smtpSecure: toBoolean(env.SMTP_SECURE, false),
  adminEmail: trimValue(env.ADMIN_EMAIL) || trimValue(env.MAIL_USER),
  requestTimeoutMs: Number(env.SMTP_TIMEOUT_MS) || 10000,
});

const getEmailMissingConfiguration = (config = getEmailConfig()) => {
  const missing = [];
  if (!config.user) missing.push("MAIL_USER");
  if (!config.password) missing.push("MAIL_PASS");
  return missing;
};

module.exports = {
  getEmailConfig,
  getEmailMissingConfiguration,
};
