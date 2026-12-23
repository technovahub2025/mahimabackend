const assert = require("node:assert/strict");
const { test } = require("node:test");

const { buildOrderEmailContent, sendOrderEmailNotifications } = require("./emailService");

class FakeNotificationModel {
  constructor() { this.records = []; }
  async findOne(query) {
    return this.records.find((record) =>
      String(record.orderId) === String(query.orderId) &&
      record.recipientEmail === query.recipientEmail &&
      record.recipientType === query.recipientType &&
      record.channel === query.channel
    ) || null;
  }
  async create(document) {
    const record = { ...document, _id: String(this.records.length + 1) };
    this.records.push(record);
    return record;
  }
  async updateOne(query, update) {
    const record = await this.findOne(query);
    if (record) Object.assign(record, update.$set || {});
    return { modifiedCount: record ? 1 : 0 };
  }
}

const order = {
  _id: "order-1",
  publicOrderNumber: "MF-20261223-0001",
  customerName: "Asha <test>",
  email: "asha@example.com",
  phone: "+919876543210",
  address: "Address",
  items: [{ name: "Wheat Bread", quantity: 2, price: 100, total: 200 }],
  totalAmount: 200,
  paymentStatus: "Paid",
  paymentVerificationStatus: "verified",
  orderStatus: "Confirmed",
};

test("email templates include customer-safe HTML and plain text order details", () => {
  const content = buildOrderEmailContent(order, "customer");
  assert.match(content.html, /Asha &lt;test&gt;/);
  assert.match(content.html, /Wheat Bread/);
  assert.match(content.text, /Order Number: MF-20261223-0001/);
  assert.match(content.text, /Total: Rs\. 200\.00/);
});

test("admin email uses the exact New Order Received subject and heading", () => {
  const content = buildOrderEmailContent(order, "admin");
  assert.equal(content.subject, "New Order Received");
  assert.match(content.html, /<h1[^>]*>New Order Received<\/h1>/);
  assert.match(content.text, /Order Number: MF-20261223-0001/);
});

test("existing orders without a public number do not expose their Mongo id", () => {
  const content = buildOrderEmailContent({ ...order, publicOrderNumber: undefined }, "customer");
  assert.match(content.text, /Order Number: Order number unavailable/);
  assert.doesNotMatch(content.text, /order-1/);
});

test("sends separate customer and admin emails and tracks accepted messages", async () => {
  const model = new FakeNotificationModel();
  const sent = [];
  const result = await sendOrderEmailNotifications(order, {
    model,
    env: { EMAIL_ENABLED: "true", RESEND_API_KEY: "re_test_key", ADMIN_EMAIL: "admin@example.com" },
    resendClient: { emails: { async send(message) { sent.push(message); return { data: { id: `msg-${sent.length}` } }; } } },
    logger: { info() {}, warn() {}, error() {} },
  });

  assert.equal(result.sent, 2);
  assert.deepEqual(sent.map((message) => message.to).sort(), ["admin@example.com", "asha@example.com"]);
  assert.equal(sent.every((message) => message.from === "orders@mahimyfoods.com"), true);
  assert.equal(model.records.every((record) => record.status === "sent"), true);
});

test("email provider failures are isolated and recorded", async () => {
  const model = new FakeNotificationModel();
  const result = await sendOrderEmailNotifications(order, {
    model,
    env: { EMAIL_ENABLED: "true", RESEND_API_KEY: "re_test_key", ADMIN_EMAIL: "admin@example.com" },
    resendClient: { emails: { async send() { return { error: { message: "Resend unavailable" } }; } } },
    logger: { info() {}, warn() {}, error() {} },
  });

  assert.equal(result.failed, 2);
  assert.equal(model.records.every((record) => record.status === "failed"), true);
});

test("missing Resend configuration skips both email recipients safely", async () => {
  const model = new FakeNotificationModel();
  let calls = 0;
  const result = await sendOrderEmailNotifications(order, {
    model,
    env: { EMAIL_ENABLED: "true", ADMIN_EMAIL: "admin@example.com" },
    resendClient: { emails: { async send() { calls += 1; } } },
    logger: { info() {}, warn() {}, error() {} },
  });

  assert.equal(result.skipped, 2);
  assert.equal(calls, 0);
  assert.equal(model.records.every((record) => record.status === "skipped"), true);
  assert.match(model.records[0].errorMessage, /RESEND_API_KEY/);
});
