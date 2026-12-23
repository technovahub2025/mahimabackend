const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { test } = require("node:test");
const { createCartSessionToken } = require("./cartSession");

process.env.CART_SESSION_SECRET = "test-cart-session-secret";
const cartToken = createCartSessionToken();
const testOrderNumber = async () => "MF-20261223-0001";

const {
  completePaidOrder,
  createPaymentOrderHandler,
  processWebhookPayload,
  verifyPaymentHandler,
  webhookHandler,
} = require("../controller/paymentcontroller");
const {
  verifyCheckoutSignature,
  verifyWebhookSignature,
} = require("./razorpayService");

const createResponse = () => ({
  statusCode: null,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

class FakeOrderModel {
  constructor(records = []) {
    this.records = records;
  }

  async findOne(query) {
    return this.records.find((record) => {
      if (query.checkoutId !== undefined) return record.checkoutId === query.checkoutId;
      return record.razorpayOrderId === query.razorpayOrderId;
    }) || null;
  }

  async findById(id) {
    return this.records.find((record) => String(record._id) === String(id)) || null;
  }

  async create(document) {
    const record = { _id: `order-${this.records.length + 1}`, ...document };
    this.records.push(record);
    return record;
  }

  async findByIdAndUpdate(id, update) {
    const record = await this.findById(id);
    if (!record) return null;
    Object.assign(record, update.$set || update);
    return record;
  }

  async findOneAndUpdate(query, update) {
    const record = this.records.find((candidate) => {
      if (String(candidate._id) !== String(query._id)) return false;
      if (query.paymentStatus?.$ne && candidate.paymentStatus === query.paymentStatus.$ne) return false;
      return true;
    });
    if (!record) return null;
    Object.assign(record, update.$set || {});
    if (update.$addToSet?.webhookEventIds && !record.webhookEventIds.includes(update.$addToSet.webhookEventIds)) {
      record.webhookEventIds.push(update.$addToSet.webhookEventIds);
    }
    return record;
  }
}

class FakeNotificationModel {
  constructor() {
    this.records = [];
  }

  async findOne(query) {
    return this.records.find((record) =>
      String(record.orderId) === String(query.orderId) &&
      record.recipientPhone === query.recipientPhone &&
      record.recipientEmail === query.recipientEmail &&
      record.recipientType === query.recipientType &&
      record.channel === query.channel
    ) || null;
  }

  async create(document) {
    const existing = await this.findOne(document);
    if (existing) {
      const error = new Error("duplicate");
      error.code = 11000;
      throw error;
    }
    const record = { _id: `${this.records.length + 1}`, ...document };
    this.records.push(record);
    return record;
  }

  async updateOne(query, update) {
    const record = await this.findOne(query);
    if (!record) return { modifiedCount: 0 };
    Object.assign(record, update.$set || {});
    if (update.$inc) {
      for (const [key, value] of Object.entries(update.$inc)) record[key] = (record[key] || 0) + value;
    }
    return { modifiedCount: 1 };
  }
}

const paidOrder = (overrides = {}) => ({
  _id: "order-1",
  cartId: "default",
  checkoutId: "checkout-1",
  customerName: "Asha",
  email: "asha@example.com",
  phone: "+919876543210",
  address: "Address",
  items: [{ productId: "product-1", name: "Wheat Bread", price: 100, quantity: 2, total: 200, trackInventory: false }],
  totalQuantity: 2,
  totalAmount: 200,
  paymentProvider: "razorpay",
  razorpayOrderId: "order_rzp_1",
  paymentAmount: 20000,
  paymentCurrency: "INR",
  paymentStatus: "Pending",
  paymentVerificationStatus: "pending",
  orderStatus: "Pending",
  webhookEventIds: [],
  ...overrides,
});

test("checkout payment amount uses trusted product price, not cart price", async () => {
  const orders = new FakeOrderModel();
  let gatewayCalls = 0;
  const response = createResponse();
  const handler = createPaymentOrderHandler({
    CartModel: { async findOne() { return { items: [{ productId: "product-1", price: 9999, quantity: 2 }] }; } },
    ProductModel: { async find() { return [{ _id: "product-1", productName: "Wheat Bread", price: 100, stock: 5, isActive: true }]; } },
    OrderModel: orders,
    generateOrderNumber: testOrderNumber,
    razorpayClient: {
      config: { keyId: "rzp_test", keySecret: "test-secret", currency: "INR" },
      async createOrder() { gatewayCalls += 1; return { id: "order_rzp_1" }; },
    },
  });

  await handler({ body: { customerName: "Asha", email: "asha@example.com", phone: "9876543210", address: "Address", checkoutId: "checkout-1" }, headers: { "x-cart-token": cartToken }, query: {} }, response);

  assert.equal(response.statusCode, 201);
  assert.equal(response.body.order.totalAmount, 200);
  assert.equal(response.body.order.publicOrderNumber, "MF-20261223-0001");
  assert.equal(response.body.payment.amount, 20000);
  assert.equal(gatewayCalls, 1);
});

test("duplicate checkout requests reuse the persisted Razorpay order", async () => {
  const orders = new FakeOrderModel([paidOrder()]);
  let gatewayCalls = 0;
  const handler = createPaymentOrderHandler({
    CartModel: { async findOne() { throw new Error("cart should not be read"); } },
    ProductModel: { async find() { throw new Error("products should not be read"); } },
    OrderModel: orders,
    razorpayClient: {
      config: { keyId: "rzp_test", keySecret: "test-secret", currency: "INR" },
      async createOrder() { gatewayCalls += 1; return { id: "new" }; },
    },
  });
  const response = createResponse();

  await handler({ body: { customerName: "Asha", email: "asha@example.com", phone: "+919876543210", address: "Address", checkoutId: "checkout-1" }, headers: { "x-cart-token": cartToken }, query: {} }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.payment.razorpayOrderId, "order_rzp_1");
  assert.equal(gatewayCalls, 0);
});

test("Razorpay order creation failure marks the internal order failed", async () => {
  const orders = new FakeOrderModel();
  const response = createResponse();
  const handler = createPaymentOrderHandler({
    CartModel: { async findOne() { return { items: [{ productId: "product-1", quantity: 1 }] }; } },
    ProductModel: { async find() { return [{ _id: "product-1", productName: "Wheat Bread", price: 100, isActive: true }]; } },
    OrderModel: orders,
    generateOrderNumber: testOrderNumber,
    razorpayClient: {
      config: { keyId: "rzp_test", keySecret: "test-secret", currency: "INR" },
      async createOrder() { throw new Error("Razorpay unavailable"); },
    },
  });

  await handler({ body: { customerName: "Asha", email: "asha@example.com", phone: "9876543210", address: "Address", checkoutId: "checkout-failed" }, headers: { "x-cart-token": cartToken }, query: {} }, response);

  assert.equal(response.statusCode, 502);
  assert.equal(orders.records[0].paymentStatus, "Failed");
  assert.equal(orders.records[0].paymentVerificationStatus, "failed");
});

test("payment callback verifies signature, amount and capture status before marking paid", async () => {
  const order = paidOrder();
  const orders = new FakeOrderModel([order]);
  let cartClears = 0;
  let notifications = 0;
  const response = createResponse();
  const handler = verifyPaymentHandler({
    OrderModel: orders,
    CartModel: { async findOneAndDelete() { cartClears += 1; } },
    notify: async () => { notifications += 1; },
    razorpayClient: {
      verifyCheckoutSignature: () => true,
      async getPayment() { return { id: "pay_1", order_id: "order_rzp_1", amount: 20000, currency: "INR", status: "captured" }; },
    },
  });

  await handler({ body: { orderId: "order-1", razorpay_order_id: "order_rzp_1", razorpay_payment_id: "pay_1", razorpay_signature: "valid" } }, response);
  assert.equal(response.statusCode, 200);
  assert.equal(order.paymentStatus, "Paid");
  assert.equal(order.paymentVerificationStatus, "verified");
  assert.equal(cartClears, 1);
  assert.equal(notifications, 1);

  const duplicateResponse = createResponse();
  await handler({ body: { orderId: "order-1", razorpay_order_id: "order_rzp_1", razorpay_payment_id: "pay_1", razorpay_signature: "valid" } }, duplicateResponse);
  assert.equal(duplicateResponse.statusCode, 200);
  assert.equal(cartClears, 1);
  assert.equal(notifications, 1);
});

test("successful limited orders deduct inventory once and duplicate completion is idempotent", async () => {
  const order = paidOrder({
    items: [{ productId: "product-1", name: "Limited Bread", price: 100, quantity: 2, total: 200, trackInventory: true }],
    paymentStatus: "Pending",
    paymentVerificationStatus: "pending",
  });
  const orders = new FakeOrderModel([order]);
  const product = { stock: 5, soldQuantity: 0 };
  let inventoryUpdates = 0;
  const ProductModel = {
    async updateOne(query, update) {
      inventoryUpdates += 1;
      if (product.stock < query.stock.$gte) return { modifiedCount: 0 };
      product.stock += update.$inc.stock;
      product.soldQuantity += update.$inc.soldQuantity;
      return { modifiedCount: 1 };
    },
  };

  const first = await completePaidOrder({
    order,
    OrderModel: orders,
    ProductModel,
    CartModel: { async findOneAndDelete() {} },
    notify: async () => {},
  });
  const second = await completePaidOrder({
    order: first.order,
    OrderModel: orders,
    ProductModel,
    CartModel: { async findOneAndDelete() {} },
    notify: async () => {},
  });

  assert.equal(first.order.paymentStatus, "Paid");
  assert.equal(first.order.inventoryDeducted, true);
  assert.equal(product.stock, 3);
  assert.equal(product.soldQuantity, 2);
  assert.equal(inventoryUpdates, 1);
  assert.equal(second.alreadyPaid, true);
});

test("invalid checkout signatures are rejected", async () => {
  const order = paidOrder();
  const response = createResponse();
  const handler = verifyPaymentHandler({
    OrderModel: new FakeOrderModel([order]),
    razorpayClient: { verifyCheckoutSignature: () => false },
  });

  await handler({ body: { orderId: "order-1", razorpay_order_id: "order_rzp_1", razorpay_payment_id: "pay_1", razorpay_signature: "bad" } }, response);
  assert.equal(response.statusCode, 400);
  assert.equal(order.paymentStatus, "Pending");
});

test("checkout and webhook signatures use the documented HMAC inputs", () => {
  const keySecret = "test-secret";
  const checkoutSignature = crypto.createHmac("sha256", keySecret).update("order_rzp_1|pay_1").digest("hex");
  assert.equal(verifyCheckoutSignature({ razorpayOrderId: "order_rzp_1", razorpayPaymentId: "pay_1", signature: checkoutSignature, keySecret }), true);
  assert.equal(verifyCheckoutSignature({ razorpayOrderId: "order_rzp_1", razorpayPaymentId: "pay_1", signature: "bad", keySecret }), false);

  const rawBody = Buffer.from('{"event":"payment.captured"}');
  const webhookSignature = crypto.createHmac("sha256", keySecret).update(rawBody).digest("hex");
  assert.equal(verifyWebhookSignature({ rawBody, signature: webhookSignature, webhookSecret: keySecret }), true);
  assert.equal(verifyWebhookSignature({ rawBody: Buffer.from('{"event":"payment.failed"}'), signature: webhookSignature, webhookSecret: keySecret }), false);
});

test("duplicate webhook events are processed once", async () => {
  const order = paidOrder();
  const orders = new FakeOrderModel([order]);
  const events = [];
  const eventModel = {
    async findOne(query) { return events.find((event) => event.eventId === query.eventId) || null; },
    async create(document) { const event = { _id: "event-1", ...document }; events.push(event); return event; },
    async updateOne(query, update) { const event = events.find((candidate) => candidate.eventId === query.eventId); if (event) Object.assign(event, update.$set || {}); return { modifiedCount: event ? 1 : 0 }; },
  };
  let notifications = 0;
  const payload = { event: "payment.captured", payload: { payment: { entity: { id: "pay_1", order_id: "order_rzp_1", amount: 20000, currency: "INR", status: "captured" } } } };
  const rawBody = Buffer.from(JSON.stringify(payload));
  const signature = crypto.createHmac("sha256", "webhook-secret").update(rawBody).digest("hex");
  const handler = webhookHandler({
    OrderModel: orders,
    CartModel: { async findOneAndDelete() {} },
    PaymentEventModel: eventModel,
    notify: async () => { notifications += 1; },
    razorpayClient: { verifyWebhookSignature: () => true },
  });

  const first = createResponse();
  await handler({ body: rawBody, headers: { "x-razorpay-signature": signature, "x-razorpay-event-id": "evt_1" } }, first);
  const second = createResponse();
  await handler({ body: rawBody, headers: { "x-razorpay-signature": signature, "x-razorpay-event-id": "evt_1" } }, second);

  assert.equal(first.statusCode, 200);
  assert.equal(second.statusCode, 200);
  assert.equal(events.length, 1);
  assert.equal(notifications, 1);
});

const webhookEventModel = (eventId) => {
  const event = { eventId, status: "processing" };
  return {
    event,
    async updateOne(query, update) {
      if (query.eventId === eventId) Object.assign(event, update.$set || {});
      return { modifiedCount: 1 };
    },
  };
};

const processTestWebhook = async (event, payload, overrides = {}) => {
  const order = paidOrder(overrides.order || {});
  const orders = new FakeOrderModel([order]);
  const events = webhookEventModel(`evt-${event}`);
  let notifications = 0;
  const result = await processWebhookPayload({
    payload: { event, payload },
    eventId: `evt-${event}`,
    OrderModel: orders,
    CartModel: { async findOneAndDelete() {} },
    PaymentEventModel: events,
    notify: async () => { notifications += 1; },
    ...overrides,
  });
  return { order, result, notifications, event: events.event };
};

const capturedEntity = (overrides = {}) => ({
  id: "pay_1",
  order_id: "order_rzp_1",
  amount: 20000,
  currency: "INR",
  status: "captured",
  ...overrides,
});

test("valid payment.captured and order.paid webhooks confirm once", async () => {
  const captured = await processTestWebhook("payment.captured", { payment: { entity: capturedEntity() } });
  assert.equal(captured.order.paymentStatus, "Paid");
  assert.equal(captured.notifications, 1);
  assert.equal(captured.event.status, "processed");

  const paid = await processTestWebhook("order.paid", {
    order: { entity: { id: "order_rzp_1", status: "paid", amount: 20000, currency: "INR" } },
    payment: { entity: capturedEntity() },
  });
  assert.equal(paid.order.paymentStatus, "Paid");
  assert.equal(paid.notifications, 1);
});

test("valid payment.failed marks an unpaid order failed without success notifications", async () => {
  const failed = await processTestWebhook("payment.failed", {
    payment: { entity: capturedEntity({ status: "failed", error_description: "declined" }) },
  });
  assert.equal(failed.order.paymentStatus, "Failed");
  assert.equal(failed.notifications, 0);
});

test("webhook validation rejects incomplete, inconsistent, or non-final provider payloads", async () => {
  const cases = [
    ["payment.captured", { payment: { entity: capturedEntity({ status: "authorized" }) } }],
    ["payment.captured", { payment: { entity: capturedEntity({ id: "" }) } }],
    ["payment.captured", { payment: { entity: capturedEntity({ amount: 1 }) } }],
    ["payment.captured", { payment: { entity: capturedEntity({ currency: "USD" }) } }],
    ["payment.captured", { payment: { entity: null } }],
    ["order.paid", { order: { entity: { id: "order_rzp_1", status: "created", amount: 20000, currency: "INR" } }, payment: { entity: capturedEntity() } }],
    ["order.paid", { order: { entity: { id: "order_rzp_other", status: "paid", amount: 20000, currency: "INR" } }, payment: { entity: capturedEntity() } }],
  ];
  for (const [event, payload] of cases) {
    await assert.rejects(
      processTestWebhook(event, payload),
      /Razorpay webhook|amount|currency/
    );
  }
});

test("a failed webhook cannot downgrade an already paid order", async () => {
  const order = paidOrder({ paymentStatus: "Paid", paymentVerificationStatus: "verified", orderStatus: "Confirmed" });
  const orders = new FakeOrderModel([order]);
  const eventModel = webhookEventModel("evt-paid-failed");
  const result = await processWebhookPayload({
    payload: { event: "payment.failed", payload: { payment: { entity: capturedEntity({ status: "failed" }) } } },
    eventId: "evt-paid-failed",
    OrderModel: orders,
    PaymentEventModel: eventModel,
    notify: async () => { throw new Error("must not notify"); },
  });
  assert.equal(result.order.paymentStatus, "Paid");
  assert.equal(order.paymentStatus, "Paid");
});

test("webhook HTTP handler rejects missing and invalid signatures before processing", async () => {
  let processed = false;
  const handler = webhookHandler({
    razorpayClient: { verifyWebhookSignature: () => { processed = true; return false; } },
  });
  const missing = createResponse();
  await handler({ body: Buffer.from("{}"), headers: {} }, missing);
  const invalid = createResponse();
  await handler({ body: Buffer.from("{}"), headers: { "x-razorpay-signature": "bad" } }, invalid);
  assert.equal(missing.statusCode, 400);
  assert.equal(invalid.statusCode, 400);
  assert.equal(processed, true);
});
