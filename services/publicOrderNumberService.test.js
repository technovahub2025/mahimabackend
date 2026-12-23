const assert = require("node:assert/strict");
const { test } = require("node:test");

const {
  formatDateKey,
  generatePublicOrderNumber,
  getPublicOrderNumber,
} = require("./publicOrderNumberService");

const createCounterModel = () => {
  const records = new Map();
  return {
    records,
    async findOneAndUpdate(query, update) {
      const current = records.get(query._id) || { _id: query._id, sequence: 0 };
      current.sequence += update.$inc.sequence;
      records.set(query._id, current);
      return { ...current };
    },
  };
};

test("formats the public order date key and number", async () => {
  const CounterModel = createCounterModel();
  const number = await generatePublicOrderNumber({
    CounterModel,
    now: new Date("2026-12-23T23:59:59.000Z"),
  });

  assert.equal(formatDateKey(new Date("2026-12-23T23:59:59.000Z")), "20261223");
  assert.equal(number, "MF-20261223-0001");
});

test("allocates unique sequence values under concurrent requests", async () => {
  const CounterModel = createCounterModel();
  const numbers = await Promise.all(
    Array.from({ length: 25 }, () =>
      generatePublicOrderNumber({
        CounterModel,
        now: new Date("2026-12-23T00:00:00.000Z"),
      })
    )
  );

  assert.equal(new Set(numbers).size, 25);
  assert.deepEqual(numbers.sort().slice(0, 3), [
    "MF-20261223-0001",
    "MF-20261223-0002",
    "MF-20261223-0003",
  ]);
  assert.equal(numbers.at(-1), "MF-20261223-0025");
});

test("keeps existing orders compatible without exposing their Mongo id", () => {
  assert.equal(getPublicOrderNumber({ publicOrderNumber: "MF-20261223-0001", _id: "mongo-id" }), "MF-20261223-0001");
  assert.equal(getPublicOrderNumber({ _id: "mongo-id" }), "Order number unavailable");
});
