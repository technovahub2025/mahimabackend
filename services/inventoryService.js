const Product = require("../model/productmodel");

class InventoryError extends Error {
  constructor(productId, message = "Insufficient product stock") {
    super(message);
    this.name = "InventoryError";
    this.code = "INSUFFICIENT_STOCK";
    this.productId = String(productId || "");
  }
}

const isInventoryTracked = (product) => product?.trackInventory !== false;

const hasInsufficientStock = (product, quantity) => {
  if (!isInventoryTracked(product)) return false;

  const stock = Number(product?.stock);
  return Number.isFinite(stock) && stock < Number(quantity);
};

const getInventoryLines = (order) => {
  const quantities = new Map();

  for (const item of Array.isArray(order?.items) ? order.items : []) {
    if (!isInventoryTracked(item)) continue;

    const productId = String(item?.productId || "");
    const quantity = Number(item?.quantity);
    if (!productId || !Number.isInteger(quantity) || quantity < 1) {
      throw new InventoryError(productId, "Order inventory data is invalid");
    }

    quantities.set(productId, (quantities.get(productId) || 0) + quantity);
  }

  return Array.from(quantities, ([productId, quantity]) => ({ productId, quantity }));
};

const restoreInventoryReservations = async (
  reservations,
  { ProductModel = Product, session } = {}
) => {
  for (const reservation of reservations) {
    await ProductModel.updateOne(
      { _id: reservation.productId },
      {
        $inc: {
          stock: reservation.quantity,
          soldQuantity: -reservation.quantity,
        },
      },
      session ? { session } : undefined
    );
  }
};

const decrementInventoryForOrder = async (
  order,
  { ProductModel = Product, session } = {}
) => {
  const reservations = [];

  try {
    for (const line of getInventoryLines(order)) {
      const result = await ProductModel.updateOne(
        {
          _id: line.productId,
          trackInventory: { $ne: false },
          stock: { $gte: line.quantity },
        },
        {
          $inc: {
            stock: -line.quantity,
            soldQuantity: line.quantity,
          },
        },
        session ? { session } : undefined
      );

      const modifiedCount = result?.modifiedCount ?? result?.nModified ?? 0;
      if (modifiedCount !== 1) {
        throw new InventoryError(line.productId);
      }

      reservations.push(line);
    }

    return { deducted: reservations.length > 0, reservations };
  } catch (error) {
    await restoreInventoryReservations(reservations, { ProductModel, session });
    throw error;
  }
};

module.exports = {
  InventoryError,
  decrementInventoryForOrder,
  getInventoryLines,
  hasInsufficientStock,
  isInventoryTracked,
  restoreInventoryReservations,
};
