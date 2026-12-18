const assert = require("node:assert/strict");
const { test } = require("node:test");

const { createGetProductsHandler } = require("../controller/productcontroller");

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

test("returns persisted product images instead of replacing them with fallback data", async () => {
  const handler = createGetProductsHandler({
    ProductModel: {
      async find() {
        return [
          {
            _id: "stored-1",
            productName: "Uploaded Bread",
            image: "data:image/png;base64,uploaded-image",
          },
        ];
      },
    },
  });
  const response = createResponse();

  await handler({}, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.products[0].image, "data:image/png;base64,uploaded-image");
});

test("uses frontend-hosted fallback image paths when no products exist", async () => {
  const handler = createGetProductsHandler({
    ProductModel: {
      async find() {
        return [];
      },
    },
  });
  const response = createResponse();

  await handler({}, response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(
    response.body.products.map((product) => product.image),
    ["/images/products/wheat-bread.png", "/images/products/white-bread.png"]
  );
});
