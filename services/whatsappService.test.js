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
  customerName: "Asha",
  email: "asha@example.com",
  phone: "+91 98765 43210",
  address: "12 Market Road",
  items: [{ name: "Wheat Bread", quantity: 2, price: 120 }],
  totalQuantity: 2,
  totalAmount: 240,
  paymentStatus: "Pending",
  orderStatus: "Pending",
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
    ["Asha", "order-123", "Wheat Bread x 2", "240.00"]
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
        json: async () => ({ error: { message: "Template is not approved" } }),
      };
    },
    logger: silentLogger,
  });

  assert.equal(fetchCalls, 1);
  assert.equal(result.failed, 1);
  assert.equal(model.records[0].status, "failed");
  assert.match(model.records[0].errorMessage, /Template is not approved/);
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
