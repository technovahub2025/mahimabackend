const Product = require("../model/productmodel");
const { hasInsufficientStock } = require("./inventoryService");

const normalizeQuantity = (value) => {
  const quantity = Number(value);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) return null;
  return quantity;
};

const calculateTrustedCart = async (cartItems, { ProductModel = Product } = {}) => {
  if (!Array.isArray(cartItems) || cartItems.length === 0) {
    throw new Error("Cart is empty");
  }

  const storedProducts = await ProductModel.find();
  const productsById = new Map(
    storedProducts.map((product) => [String(product._id), product])
  );
  const items = [];

  for (const cartItem of cartItems) {
    const productId = String(cartItem?.productId || "");
    const quantity = normalizeQuantity(cartItem?.quantity);
    const product = productsById.get(productId);

    if (!productId || !quantity) throw new Error("Each product must have a valid quantity");
    if (!product) throw new Error(`Product ${productId} is no longer available`);
    if (product.isActive === false) throw new Error(`${product.productName} is not available`);

    if (hasInsufficientStock(product, quantity)) {
      throw new Error(`${product.productName} has insufficient stock`);
    }

    const price = Number(product.price);
    if (!Number.isFinite(price) || price < 0) {
      throw new Error(`${product.productName} has an invalid price`);
    }

    items.push({
      productId,
      name: String(product.productName || product.name || "Product"),
      description: String(product.description || ""),
      price,
      rating: Number(product.rating) || 0,
      category: String(product.category || ""),
      image: String(product.image || ""),
      quantity,
      trackInventory: product.trackInventory !== false,
      total: price * quantity,
    });
  }

  const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);
  const totalAmount = items.reduce((sum, item) => sum + item.total, 0);
  const paymentAmount = Math.round(totalAmount * 100);

  if (!Number.isSafeInteger(paymentAmount) || paymentAmount <= 0) {
    throw new Error("Order amount must be greater than zero");
  }

  return { items, totalQuantity, totalAmount, paymentAmount };
};

module.exports = {
  calculateTrustedCart,
  normalizeQuantity,
};
