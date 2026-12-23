const OrderCounter = require("../model/ordercountermodel");

const PUBLIC_ORDER_NUMBER_FALLBACK = "Order number unavailable";

const formatDateKey = (value = new Date()) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error("A valid order date is required");
  }

  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, "0"),
    String(date.getUTCDate()).padStart(2, "0"),
  ].join("");
};

const generatePublicOrderNumber = async ({
  CounterModel = OrderCounter,
  now = new Date(),
} = {}) => {
  const dateKey = formatDateKey(now);
  let counter;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      counter = await CounterModel.findOneAndUpdate(
        { _id: `order:${dateKey}` },
        {
          $inc: { sequence: 1 },
          $setOnInsert: { dateKey },
        },
        {
          new: true,
          upsert: true,
          setDefaultsOnInsert: true,
        }
      );
      break;
    } catch (error) {
      if (error?.code !== 11000 || attempt === 2) throw error;
    }
  }
  const sequence = Number(counter?.sequence);

  if (!Number.isSafeInteger(sequence) || sequence < 1) {
    throw new Error("Unable to allocate a public order number");
  }

  return `MF-${dateKey}-${String(sequence).padStart(4, "0")}`;
};

const getPublicOrderNumber = (order) => {
  const publicOrderNumber = String(order?.publicOrderNumber || "").trim();
  return publicOrderNumber || PUBLIC_ORDER_NUMBER_FALLBACK;
};

module.exports = {
  PUBLIC_ORDER_NUMBER_FALLBACK,
  formatDateKey,
  generatePublicOrderNumber,
  getPublicOrderNumber,
};
