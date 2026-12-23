const assert = require("node:assert/strict");
const { test } = require("node:test");

const { calculateTrustedCart } = require("./orderPricingService");

test("checkout prices items from MongoDB instead of cart-supplied prices", async () => {
  const result = await calculateTrustedCart(
    [{ productId: "bread-1", name: "Fake name", price: 1, quantity: 2 }],
    {
      ProductModel: {
        async find() {
          return [{ _id: "bread-1", productName: "Wheat Bread", price: 160, isActive: true }];
        },
      },
    }
  );

  assert.equal(result.items[0].name, "Wheat Bread");
  assert.equal(result.items[0].price, 160);
  assert.equal(result.totalAmount, 320);
  assert.equal(result.paymentAmount, 32000);
});

test("checkout rejects IDs that are absent from the real catalog", async () => {
  await assert.rejects(
    calculateTrustedCart(
      [{ productId: "missing-product", price: 1, quantity: 1 }],
      { ProductModel: { async find() { return []; } } }
    ),
    /no longer available/
  );
});

test("unlimited products accept valid quantities with zero stock", async () => {
  const result = await calculateTrustedCart(
    [{ productId: "wheat", quantity: 100, price: 1 }],
    {
      ProductModel: {
        async find() {
          return [{ _id: "wheat", productName: "Wheat Bread", price: 160, stock: 0, trackInventory: false, isActive: true }];
        },
      },
    }
  );

  assert.equal(result.items[0].trackInventory, false);
  assert.equal(result.totalQuantity, 100);
});

test("limited products reject a quantity greater than available stock", async () => {
  await assert.rejects(
    calculateTrustedCart(
      [{ productId: "limited", quantity: 2 }],
      {
        ProductModel: {
          async find() {
            return [{ _id: "limited", productName: "Limited Bread", price: 160, stock: 1, trackInventory: true, isActive: true }];
          },
        },
      }
    ),
    /insufficient stock/
  );
});
