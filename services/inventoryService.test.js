const assert = require("node:assert/strict");
const { test } = require("node:test");

const {
  decrementInventoryForOrder,
  hasInsufficientStock,
} = require("./inventoryService");

const createProductModel = (initialStock) => {
  const state = new Map(
    Object.entries(initialStock).map(([productId, stock]) => [productId, { stock, soldQuantity: 0 }])
  );

  return {
    state,
    async updateOne(query, update) {
      const product = state.get(String(query._id));
      const requiredStock = query.stock?.$gte;

      if (
        !product ||
        query.trackInventory?.$ne === false && product.trackInventory === false ||
        (requiredStock !== undefined && product.stock < requiredStock)
      ) {
        return { modifiedCount: 0 };
      }

      product.stock += update.$inc.stock;
      product.soldQuantity += update.$inc.soldQuantity;
      return { modifiedCount: 1 };
    },
  };
};

test("unlimited products skip stock deduction", async () => {
  let updateCalls = 0;
  const result = await decrementInventoryForOrder(
    { items: [{ productId: "wheat", quantity: 500, trackInventory: false }] },
    {
      ProductModel: {
        async updateOne() {
          updateCalls += 1;
          return { modifiedCount: 1 };
        },
      },
    }
  );

  assert.equal(result.deducted, false);
  assert.equal(updateCalls, 0);
});

test("limited products deduct stock and increment sold quantity atomically", async () => {
  const ProductModel = createProductModel({ bread: 5 });
  const result = await decrementInventoryForOrder(
    { items: [{ productId: "bread", quantity: 3, trackInventory: true }] },
    { ProductModel }
  );

  assert.equal(result.deducted, true);
  assert.equal(ProductModel.state.get("bread").stock, 2);
  assert.equal(ProductModel.state.get("bread").soldQuantity, 3);
});

test("a failed multi-product deduction rolls back earlier reservations", async () => {
  const ProductModel = createProductModel({ bread: 5, milk: 1 });

  await assert.rejects(
    decrementInventoryForOrder(
      {
        items: [
          { productId: "bread", quantity: 2, trackInventory: true },
          { productId: "milk", quantity: 2, trackInventory: true },
        ],
      },
      { ProductModel }
    ),
    /Insufficient product stock/
  );

  assert.equal(ProductModel.state.get("bread").stock, 5);
  assert.equal(ProductModel.state.get("bread").soldQuantity, 0);
});

test("concurrent limited checkouts cannot drive stock below zero", async () => {
  const ProductModel = createProductModel({ bread: 3 });
  const order = { items: [{ productId: "bread", quantity: 2, trackInventory: true }] };
  const results = await Promise.allSettled([
    decrementInventoryForOrder(order, { ProductModel }),
    decrementInventoryForOrder(order, { ProductModel }),
  ]);

  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.filter((result) => result.status === "rejected").length, 1);
  assert.equal(ProductModel.state.get("bread").stock, 1);
  assert.equal(ProductModel.state.get("bread").soldQuantity, 2);
});

test("tracked stock validation rejects zero stock while unlimited stock does not", () => {
  assert.equal(hasInsufficientStock({ trackInventory: true, stock: 0 }, 1), true);
  assert.equal(hasInsufficientStock({ trackInventory: false, stock: 0 }, 1), false);
});
