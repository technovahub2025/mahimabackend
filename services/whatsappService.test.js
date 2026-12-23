const assert = require("node:assert/strict");
const { test } = require("node:test");

const {
  buildOrderTemplatePayload,
  checkWhatsAppConfiguration,
  normalizePhoneNumber,
  sendOrderNotification,
} = require("./whatsappService");

const silentLogger = {
  info() {},
  warn() {},
  error() {},
};

class FakeNotificationModel {
  constructor() {
    this.records = [];
  }

  async findOne(query) {
    return (
      this.records.find(
        (record) =>
          String(record.orderId) === String(query.orderId) &&
          record.recipientPhone === query.recipientPhone &&
          record.recipientType === query.recipientType &&
          record.channel === query.channel
      ) || null
    );
  }

  async create(document) {
    if (await this.findOne(document)) {
      const error = new Error("duplicate notification");
      error.code = 11000;
      throw error;
    }

    const record = {
      ...document,
      _id: `${this.records.length + 1}`,
    };
    this.records.push(record);
    return record;
  }

  async updateOne(query, update) {
    const record = await this.findOne(query);
    if (record) {
      Object.assign(record, update.$set);
      for (const [key, value] of Object.entries(update.$inc || {})) {
        record[key] = (record[key] || 0) + value;
      }
    }
    return { acknowledged: true, modifiedCount: record ? 1 : 0 };
  }
}

const readyEnvironment = (overrides = {}) => ({
  WHATSAPP_ENABLED: "true",
  WHATSAPP_ACCESS_TOKEN: "test-token",
  WHATSAPP_PHONE_NUMBER_ID: "phone-number-id",
  WHATSAPP_API_VERSION: "v22.0",
  WHATSAPP_ORDER_TEMPLATE_NAME: "order_received",
  WHATSAPP_TEMPLATE_APPROVED: "true",
  WHATSAPP_TEMPLATE_LANGUAGE: "en",
  WHATSAPP_NOTIFY_CUSTOMER: "true",
  WHATSAPP_NOTIFY_ADMIN: "false",
  WHATSAPP_DEFAULT_COUNTRY_CODE: "91",
  ...overrides,
});

const order = {
  _id: "order-123",
  publicOrderNumber: "MF-20261223-0001",
  customerName: "Asha",
  email: "asha@example.com",
  phone: "+91 98765 43210",
  address: "12 Market Road",
  items: [{ name: "Wheat Bread", quantity: 2, price: 120 }],
  totalQuantity: 2,
  totalAmount: 240,
  paymentVerificationStatus: "verified",
  paymentStatus: "Paid",
  orderStatus: "Confirmed",
};

test("normalizes supported phone formats and rejects unsafe values", () => {
  assert.equal(normalizePhoneNumber("+91 (98765) 43210"), "919876543210");
  assert.equal(normalizePhoneNumber("0091 98765 43210"), "919876543210");
  assert.equal(normalizePhoneNumber("9876543210", "91"), "919876543210");
  assert.equal(normalizePhoneNumber("not-a-phone"), null);
  assert.equal(normalizePhoneNumber("123"), null);
});

test("builds the approved-template payload from persisted order fields", () => {
  const payload = buildOrderTemplatePayload(order, "919876543210", {
    orderTemplateName: "order_received",
    templateLanguage: "en",
    templateParameters: ["customerName", "orderId", "items", "totalAmount"],
    defaultCountryCode: "91",
  });

  assert.equal(payload.to, "919876543210");
  assert.equal(payload.template.name, "order_received");
  assert.deepEqual(
    payload.template.components[0].parameters.map((parameter) => parameter.text),
    ["Asha", "MF-20261223-0001", "Wheat Bread x 2", "240.00"]
  );
});

test("builds hello_world with en_US and no body parameters", () => {
  const payload = buildOrderTemplatePayload(order, "919876543210", {
    orderTemplateName: "hello_world",
    templateLanguage: "en",
    templateParameters: ["customerName", "orderId", "items", "totalAmount", "orderStatus"],
    defaultCountryCode: "91",
  });

  assert.equal(payload.template.name, "hello_world");
  assert.equal(payload.template.language.code, "en_US");
  assert.equal(payload.template.components, undefined);
});

test("builds named customer and admin template payloads in the approved order", () => {
  const config = {
    customerTemplateName: "mahimy_order_confirmation",
    adminTemplateName: "mahimy_admin_order_alert",
    templateLanguage: "en_US",
    templateParameterFormat: "NAMED",
    customerTemplateParameters: [
      "customer_name",
      "order_id",
      "order_items",
      "total_quantity",
      "total_amount",
      "payment_status",
      "order_status",
    ],
    adminTemplateParameters: [
      "order_id",
      "customer_name",
      "customer_phone",
      "delivery_address",
      "order_items",
      "total_quantity",
      "total_amount",
      "payment_status",
      "order_status",
    ],
    defaultCountryCode: "91",
  };
  const paidOrder = {
    ...order,
    paymentAmount: 24000,
    items: [
      { name: "Wheat Bread", quantity: 2 },
      { name: "White Bread", quantity: 1 },
    ],
    totalQuantity: 999,
  };

  const customerPayload = buildOrderTemplatePayload(paidOrder, "919876543210", config, "customer");
  const adminPayload = buildOrderTemplatePayload(paidOrder, "919111111111", config, "admin");

  assert.equal(customerPayload.template.name, "mahimy_order_confirmation");
  assert.equal(adminPayload.template.name, "mahimy_admin_order_alert");
  assert.deepEqual(
    customerPayload.template.components[0].parameters.map((parameter) => [parameter.parameter_name, parameter.text]),
    [
      ["customer_name", "Asha"],
      ["order_id", "MF-20261223-0001"],
      ["order_items", "Wheat Bread x 2, White Bread x 1"],
      ["total_quantity", "3"],
      ["total_amount", "₹240.00"],
      ["payment_status", "Paid"],
      ["order_status", "Confirmed"],
    ]
  );
  assert.deepEqual(
    adminPayload.template.components[0].parameters.map((parameter) => [parameter.parameter_name, parameter.text]),
    [
      ["order_id", "MF-20261223-0001"],
      ["customer_name", "Asha"],
      ["customer_phone", "919876543210"],
      ["delivery_address", "12 Market Road"],
      ["order_items", "Wheat Bread x 2, White Bread x 1"],
      ["total_quantity", "3"],
      ["total_amount", "₹240.00"],
      ["payment_status", "Paid"],
      ["order_status", "Confirmed"],
    ]
  );
});

test("skips safely when WhatsApp is disabled and makes no external request", async () => {
  const model = new FakeNotificationModel();
  let fetchCalls = 0;

  const result = await sendOrderNotification(order, {
    model,
    env: readyEnvironment({ WHATSAPP_ENABLED: "false" }),
    fetchImpl: async () => {
      fetchCalls += 1;
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: "x" }] }) };
    },
    logger: silentLogger,
  });

  assert.equal(fetchCalls, 0);
  assert.equal(result.skipped, 1);
  assert.equal(model.records[0].status, "skipped");
});

test("does not call Meta for an unpaid order", async () => {
  const model = new FakeNotificationModel();
  let fetchCalls = 0;

  const result = await sendOrderNotification(
    { ...order, paymentStatus: "Pending", paymentVerificationStatus: "pending" },
    {
      model,
      env: readyEnvironment(),
      fetchImpl: async () => {
        fetchCalls += 1;
        return { ok: true, status: 200, json: async () => ({ messages: [{ id: "unexpected" }] }) };
      },
      logger: silentLogger,
    }
  );

  assert.equal(fetchCalls, 0);
  assert.equal(result.skipped, 1);
  assert.equal(result.reason, "Payment is not verified");
  assert.equal(model.records.length, 0);
});

test("does not call Meta before the template is approved", async () => {
  const model = new FakeNotificationModel();
  let fetchCalls = 0;

  const result = await sendOrderNotification(order, {
    model,
    env: readyEnvironment({ WHATSAPP_TEMPLATE_APPROVED: "false" }),
    fetchImpl: async () => {
      fetchCalls += 1;
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: "x" }] }) };
    },
    logger: silentLogger,
  });

  assert.equal(checkWhatsAppConfiguration(readyEnvironment({ WHATSAPP_TEMPLATE_APPROVED: "false" })).status, "configuration_required");
  assert.equal(fetchCalls, 0);
  assert.equal(result.skipped, 1);
  assert.match(model.records[0].errorMessage, /WHATSAPP_TEMPLATE_APPROVED=true/);
});

test("missing credentials are recorded as skipped without breaking the workflow", async () => {
  const model = new FakeNotificationModel();
  let fetchCalls = 0;

  const result = await sendOrderNotification(order, {
    model,
    env: readyEnvironment({ WHATSAPP_ACCESS_TOKEN: "" }),
    fetchImpl: async () => {
      fetchCalls += 1;
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: "x" }] }) };
    },
    logger: silentLogger,
  });

  assert.equal(fetchCalls, 0);
  assert.equal(result.skipped, 1);
  assert.match(model.records[0].errorMessage, /WHATSAPP_ACCESS_TOKEN/);
});

test("records provider failures without throwing", async () => {
  const model = new FakeNotificationModel();
  let fetchCalls = 0;

  const result = await sendOrderNotification(order, {
    model,
    env: readyEnvironment(),
    fetchImpl: async () => {
      fetchCalls += 1;
      return {
        ok: false,
        status: 400,
        json: async () => ({ error: { message: "Bearer super-secret-token: template is not approved" } }),
      };
    },
    logger: silentLogger,
  });

  assert.equal(fetchCalls, 1);
  assert.equal(result.failed, 1);
  assert.equal(model.records[0].status, "failed");
  assert.match(model.records[0].errorMessage, /Bearer \[redacted\]/);
  assert.doesNotMatch(model.records[0].errorMessage, /super-secret-token/);
});

test("does not send a duplicate for the same order and recipient", async () => {
  const model = new FakeNotificationModel();
  let fetchCalls = 0;
  const fetchImpl = async () => {
    fetchCalls += 1;
    return { ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.1" }] }) };
  };

  const first = await sendOrderNotification(order, {
    model,
    env: readyEnvironment(),
    fetchImpl,
    logger: silentLogger,
  });
  const second = await sendOrderNotification(order, {
    model,
    env: readyEnvironment(),
    fetchImpl,
    logger: silentLogger,
  });

  assert.equal(first.sent, 1);
  assert.equal(second.duplicate, 1);
  assert.equal(fetchCalls, 1);
});

test("notification retries reuse the persisted public order number", async () => {
  const model = new FakeNotificationModel();
  model.records.push({
    orderId: order._id,
    recipientPhone: "919876543210",
    recipientType: "customer",
    channel: "whatsapp",
    status: "failed",
    providerAccepted: false,
    attempts: 1,
  });
  let payload;

  const result = await sendOrderNotification(order, {
    model,
    retryFailed: true,
    env: readyEnvironment({
      WHATSAPP_CUSTOMER_TEMPLATE_NAME: "mahimy_order_confirmation",
      WHATSAPP_TEMPLATE_PARAMETER_FORMAT: "NAMED",
      WHATSAPP_TEMPLATE_LANGUAGE: "en_US",
    }),
    fetchImpl: async (_url, options) => {
      payload = JSON.parse(options.body);
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.public-number" }] }) };
    },
    logger: silentLogger,
  });

  assert.equal(result.sent, 1);
  assert.equal(
    payload.template.components[0].parameters.find((parameter) => parameter.parameter_name === "order_id").text,
    "MF-20261223-0001"
  );
});

test("retries a configuration-skipped WhatsApp notification without duplicating it", async () => {
  const model = new FakeNotificationModel();
  model.records.push({
    _id: "notification-1",
    orderId: order._id,
    recipientPhone: "919876543210",
    recipientType: "customer",
    channel: "whatsapp",
    status: "skipped",
    errorMessage: "WhatsApp configuration required: WHATSAPP_TEMPLATE_APPROVED=true",
    attempts: 1,
    providerAccepted: false,
  });
  let fetchCalls = 0;

  const options = {
    model,
    retrySkipped: true,
    env: readyEnvironment({ WHATSAPP_ORDER_TEMPLATE_NAME: "hello_world" }),
    fetchImpl: async () => {
      fetchCalls += 1;
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.retry" }] }) };
    },
    logger: silentLogger,
  };

  const first = await sendOrderNotification(order, options);
  const second = await sendOrderNotification(order, options);

  assert.equal(first.sent, 1);
  assert.equal(second.duplicate, 1);
  assert.equal(fetchCalls, 1);
  assert.equal(model.records[0].status, "accepted");
  assert.equal(model.records[0].providerAccepted, true);
});

test("retries customer and admin WhatsApp records independently", async () => {
  const model = new FakeNotificationModel();
  for (const [recipientPhone, recipientType] of [
    ["919876543210", "customer"],
    ["919111111111", "admin"],
  ]) {
    model.records.push({
      orderId: order._id,
      recipientPhone,
      recipientType,
      channel: "whatsapp",
      status: "skipped",
      errorMessage: "WhatsApp configuration required: WHATSAPP_TEMPLATE_APPROVED=true",
      attempts: 1,
      providerAccepted: false,
    });
  }

  const result = await sendOrderNotification(order, {
    model,
    retrySkipped: true,
    env: readyEnvironment({
      WHATSAPP_ORDER_TEMPLATE_NAME: "hello_world",
      WHATSAPP_NOTIFY_ADMIN: "true",
      WHATSAPP_ADMIN_PHONE_NUMBER: "+91 91111 11111",
    }),
    fetchImpl: async (_url, options) => {
      const payload = JSON.parse(options.body);
      if (payload.to === "919111111111") {
        return { ok: false, status: 400, json: async () => ({ error: { message: "Admin delivery rejected" } }) };
      }
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.customer.retry" }] }) };
    },
    logger: silentLogger,
  });

  assert.equal(result.sent, 1);
  assert.equal(result.failed, 1);
  assert.equal(model.records.find((record) => record.recipientType === "customer").status, "accepted");
  assert.equal(model.records.find((record) => record.recipientType === "admin").status, "failed");
});

test("WhatsApp retry leaves an already-sent email notification untouched", async () => {
  const model = new FakeNotificationModel();
  model.records.push({
    _id: "email-notification-1",
    orderId: order._id,
    recipientPhone: "",
    recipientEmail: "asha@example.com",
    recipientType: "customer",
    channel: "email",
    status: "sent",
    providerAccepted: true,
  });
  model.records.push({
    _id: "whatsapp-notification-1",
    orderId: order._id,
    recipientPhone: "919876543210",
    recipientType: "customer",
    channel: "whatsapp",
    status: "skipped",
    errorMessage: "WhatsApp configuration required: WHATSAPP_TEMPLATE_APPROVED=true",
    attempts: 1,
    providerAccepted: false,
  });

  const result = await sendOrderNotification(order, {
    model,
    retrySkipped: true,
    env: readyEnvironment({ WHATSAPP_ORDER_TEMPLATE_NAME: "hello_world" }),
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ messages: [{ id: "wamid.retry.email-safe" }] }),
    }),
    logger: silentLogger,
  });

  assert.equal(result.sent, 1);
  assert.equal(model.records.find((record) => record.channel === "email").status, "sent");
});

test("handles an invalid customer phone without calling Meta", async () => {
  const model = new FakeNotificationModel();
  let fetchCalls = 0;

  const result = await sendOrderNotification(
    { ...order, phone: "not-a-phone" },
    {
      model,
      env: readyEnvironment(),
      fetchImpl: async () => {
        fetchCalls += 1;
        return { ok: true, status: 200, json: async () => ({ messages: [{ id: "x" }] }) };
      },
      logger: silentLogger,
    }
  );

  assert.equal(fetchCalls, 0);
  assert.equal(result.skipped, 1);
  assert.equal(model.records[0].errorMessage, "Customer phone number is missing or invalid");
});

test("supports separate customer and admin recipients", async () => {
  const model = new FakeNotificationModel();
  const recipients = [];

  const result = await sendOrderNotification(order, {
    model,
    env: readyEnvironment({
      WHATSAPP_NOTIFY_ADMIN: "true",
      WHATSAPP_ADMIN_PHONE_NUMBER: "+91 91111 11111",
    }),
    fetchImpl: async (_url, options) => {
      recipients.push(JSON.parse(options.body).to);
      return {
        ok: true,
        status: 200,
        json: async () => ({ messages: [{ id: `wamid.${recipients.length}` }] }),
      };
    },
    logger: silentLogger,
  });

  assert.equal(result.sent, 2);
  assert.deepEqual(recipients.sort(), ["919111111111", "919876543210"]);
  assert.deepEqual(
    model.records.map((record) => record.recipientType).sort(),
    ["admin", "customer"]
  );
});

test("delivers hello_world independently to customer and admin", async () => {
  const model = new FakeNotificationModel();
  const deliveries = [];

  const result = await sendOrderNotification(order, {
    model,
    env: readyEnvironment({
      WHATSAPP_ORDER_TEMPLATE_NAME: "hello_world",
      WHATSAPP_TEMPLATE_LANGUAGE: "en",
      WHATSAPP_NOTIFY_ADMIN: "true",
      WHATSAPP_ADMIN_PHONE_NUMBER: "+91 91111 11111",
    }),
    fetchImpl: async (_url, options) => {
      const payload = JSON.parse(options.body);
      deliveries.push({
        to: payload.to,
        language: payload.template.language.code,
        components: payload.template.components,
      });
      return {
        ok: true,
        status: 200,
        json: async () => ({ messages: [{ id: `wamid.hello.${deliveries.length}` }] }),
      };
    },
    logger: silentLogger,
  });

  assert.equal(result.sent, 2);
  assert.deepEqual(deliveries.map((delivery) => delivery.to).sort(), ["919111111111", "919876543210"]);
  assert.deepEqual(deliveries.map((delivery) => delivery.language), ["en_US", "en_US"]);
  assert.deepEqual(deliveries.map((delivery) => delivery.components), [undefined, undefined]);
  assert.deepEqual(
    model.records.map((record) => record.recipientType).sort(),
    ["admin", "customer"]
  );
});
