const DEFAULT_TEMPLATE_PARAMETERS = [
  "customerName",
  "orderId",
  "items",
  "totalAmount",
  "orderStatus",
];

const CUSTOMER_TEMPLATE_PARAMETERS = [
  "customer_name",
  "order_id",
  "order_items",
  "total_quantity",
  "total_amount",
  "payment_status",
  "order_status",
];

const ADMIN_TEMPLATE_PARAMETERS = [
  "order_id",
  "customer_name",
  "customer_phone",
  "delivery_address",
  "order_items",
  "total_quantity",
  "total_amount",
  "payment_status",
  "order_status",
];

const toBoolean = (value, fallback) => {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }

  return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
};

const trimValue = (value) => String(value || "").trim();

const getWhatsAppConfig = (env = process.env) => {
  const legacyTemplateName = trimValue(env.WHATSAPP_ORDER_TEMPLATE_NAME);
  const customerTemplateName =
    trimValue(env.WHATSAPP_CUSTOMER_TEMPLATE_NAME) || legacyTemplateName;
  const adminTemplateName =
    trimValue(env.WHATSAPP_ADMIN_TEMPLATE_NAME) || legacyTemplateName;
  const explicitTemplates = Boolean(
    trimValue(env.WHATSAPP_CUSTOMER_TEMPLATE_NAME) ||
      trimValue(env.WHATSAPP_ADMIN_TEMPLATE_NAME)
  );
  const templateParameterFormat = (
    trimValue(env.WHATSAPP_TEMPLATE_PARAMETER_FORMAT) ||
    (explicitTemplates ? "NAMED" : "POSITIONAL")
  ).toUpperCase();
  const templateParameters = trimValue(env.WHATSAPP_ORDER_TEMPLATE_PARAMETERS)
    .split(",")
    .map((parameter) => parameter.trim())
    .filter(Boolean);

  return {
    enabled: toBoolean(env.WHATSAPP_ENABLED, false),
    accessToken: trimValue(env.WHATSAPP_ACCESS_TOKEN),
    phoneNumberId: trimValue(env.WHATSAPP_PHONE_NUMBER_ID),
    businessAccountId: trimValue(env.WHATSAPP_BUSINESS_ACCOUNT_ID),
    apiVersion: trimValue(env.WHATSAPP_API_VERSION),
    orderTemplateName: legacyTemplateName,
    customerTemplateName,
    adminTemplateName,
    templateApproved: toBoolean(env.WHATSAPP_TEMPLATE_APPROVED, false),
    templateLanguage: trimValue(env.WHATSAPP_TEMPLATE_LANGUAGE) || "en",
    templateParameterFormat,
    adminPhoneNumber: trimValue(env.WHATSAPP_ADMIN_PHONE_NUMBER),
    notifyCustomer: toBoolean(env.WHATSAPP_NOTIFY_CUSTOMER, true),
    notifyAdmin: toBoolean(env.WHATSAPP_NOTIFY_ADMIN, true),
    defaultCountryCode: trimValue(env.WHATSAPP_DEFAULT_COUNTRY_CODE) || "91",
    templateParameters:
      templateParameters.length > 0 ? templateParameters : DEFAULT_TEMPLATE_PARAMETERS,
    customerTemplateParameters: CUSTOMER_TEMPLATE_PARAMETERS,
    adminTemplateParameters: ADMIN_TEMPLATE_PARAMETERS,
    requestTimeoutMs: Number(env.WHATSAPP_REQUEST_TIMEOUT_MS) || 10000,
  };
};

const getCoreMissingConfiguration = (config, recipientType) => {
  const missing = [];
  const notifyCustomer = config.notifyCustomer !== false;
  const notifyAdmin = config.notifyAdmin !== false;

  const recipientTypes = recipientType
    ? [recipientType]
    : [
        ...(notifyCustomer ? ["customer"] : []),
        ...(notifyAdmin ? ["admin"] : []),
      ];

  const activeRecipientTypes = recipientTypes.filter((type) =>
    type === "admin" ? notifyAdmin : notifyCustomer
  );

  if (activeRecipientTypes.length === 0) return missing;

  if (!config.accessToken) missing.push("WHATSAPP_ACCESS_TOKEN");
  if (!config.phoneNumberId) missing.push("WHATSAPP_PHONE_NUMBER_ID");
  if (!config.apiVersion) missing.push("WHATSAPP_API_VERSION");
  const templateChecks = activeRecipientTypes.map((type) => ({
    name: type === "admin"
      ? config.adminTemplateName || config.orderTemplateName
      : config.customerTemplateName || config.orderTemplateName,
    variable: type === "admin"
      ? "WHATSAPP_ADMIN_TEMPLATE_NAME"
      : "WHATSAPP_CUSTOMER_TEMPLATE_NAME",
  }));

  for (const templateCheck of templateChecks) {
    if (!templateCheck.name && !missing.includes(templateCheck.variable)) {
      missing.push(templateCheck.variable);
    }
  }
  if (!config.templateApproved) missing.push("WHATSAPP_TEMPLATE_APPROVED=true");

  return missing;
};

const getWhatsAppReadiness = (config = getWhatsAppConfig()) => {
  if (!config.enabled) {
    return {
      enabled: false,
      ready: false,
      status: "disabled",
      missing: [],
    };
  }

  const missing = getCoreMissingConfiguration(config);

  return {
    enabled: true,
    ready: missing.length === 0,
    status: missing.length === 0 ? "ready" : "configuration_required",
    missing,
  };
};

module.exports = {
  ADMIN_TEMPLATE_PARAMETERS,
  CUSTOMER_TEMPLATE_PARAMETERS,
  DEFAULT_TEMPLATE_PARAMETERS,
  getCoreMissingConfiguration,
  getWhatsAppConfig,
  getWhatsAppReadiness,
};
