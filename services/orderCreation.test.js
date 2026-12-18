const assert = require("node:assert/strict");
const { test } = require("node:test");

const { createCheckoutHandler } = require("../controller/checkout");
const { createOrderHandler } = require("../controller/odercontroller");
const { notifyOrderSafely } = require("./orderNotificationWorkflow");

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

const cart = {
  items: [
    {
      productId: "bread-1",
      name: "Wheat Bread",
      description: "Fresh bread",
      price: 120,
      rating: 5,
      category: "Bread",
      image: "image-data",
      quantity: 2,
    },
  ],
};

test("successful checkout saves the order and triggers notification after persistence", async () => {
  let createdOrder;
  let deletedCartId;
  const notifications = [];
  const handler = createCheckoutHandler({
    CartModel: {
      async findOne() {
        return cart;
      },
      async findOneAndDelete(query) {
        deletedCartId = query.cartId;
      },
    },
    OrderModel: {
      async create(document) {
        createdOrder = { _id: "order-1", ...document };
        return createdOrder;
      },
    },
    async notifyOrder(order) {
      notifications.push(order);
    },
  });
  const response = createResponse();

  await handler(
    {
      body: {
        customerName: "Asha",
        email: "asha@example.com",
        phone: "+919876543210",
        address: "12 Market Road",
      },
      query: {},
      headers: {},
    },
    response
  );

  assert.equal(response.statusCode, 201);
  assert.equal(deletedCartId, "default");
  assert.equal(createdOrder.totalQuantity, 2);
  assert.equal(createdOrder.totalAmount, 240);
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0]._id, "order-1");
});

test("failed order persistence does not trigger notification", async () => {
  let notificationCalls = 0;
  const handler = createCheckoutHandler({
    CartModel: {
      async findOne() {
        return cart;
      },
      async findOneAndDelete() {},
    },
    OrderModel: {
      async create() {
        throw new Error("database unavailable");
      },
    },
    async notifyOrder() {
      notificationCalls += 1;
    },
  });
  const response = createResponse();

  await handler(
    {
      body: { customerName: "Asha", phone: "9876543210", address: "Address" },
      query: {},
      headers: {},
    },
    response
  );

  assert.equal(response.statusCode, 500);
  assert.equal(notificationCalls, 0);
  assert.equal(response.body.message, "database unavailable");
});

test("notification workflow swallows unexpected notification errors", async () => {
  const result = await notifyOrderSafely({ _id: "order-2" }, async () => {
    throw new Error("provider unavailable");
  });

  assert.equal(result.orderId, "order-2");
  assert.equal(result.failed, 1);
});

test("the authenticated order creation path uses the same notification workflow", async () => {
  const notifications = [];
  const handler = createOrderHandler({
    OrderModel: {
      async create(document) {
        return { _id: "order-3", ...document };
      },
    },
    async notifyOrder(order) {
      notifications.push(order);
    },
  });
  const response = createResponse();

  await handler(
    {
      body: {
        customerName: "Asha",
        phone: "+919876543210",
        address: "Address",
        items: [{ productId: "bread-1", name: "Wheat Bread", price: 120, quantity: 1 }],
      },
    },
    response
  );

  assert.equal(response.statusCode, 201);
  assert.equal(notifications[0]._id, "order-3");
});
