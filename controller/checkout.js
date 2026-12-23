const Cart = require("../model/cartmodel");
const Order = require("../model/ordermodel");
const { getCartIdFromRequest } = require("../services/cartSession");
const { generatePublicOrderNumber } = require("../services/publicOrderNumberService");

const buildOrderItems = (items) =>
  items.map((item) => ({
    productId: item.productId,
    name: item.name,
    description: item.description || "",
    price: Number(item.price),
    rating: Number(item.rating || 0),
    category: item.category || "",
    image: item.image || "",
    quantity: Number(item.quantity),
    trackInventory: item.trackInventory !== false,
    total: Number(item.price) * Number(item.quantity),
  }));

const createCheckoutHandler = ({
  CartModel = Cart,
  OrderModel = Order,
  generateOrderNumber = generatePublicOrderNumber,
} = {}) => async (req, res) => {
  try {
    const cartId = getCartIdFromRequest(req);
    if (!cartId) {
      return res.status(400).json({ message: "A valid cart session is required" });
    }
    const { customerName, email = "", phone, address } = req.body;

    if (!customerName || !phone || !address) {
      return res.status(400).json({
        message: "customerName, phone, and address are required",
      });
    }

    const cart = await CartModel.findOne({ cartId });

    if (!cart || cart.items.length === 0) {
      return res.status(400).json({
        message: "Cart is empty",
      });
    }

    const items = buildOrderItems(cart.items);
    const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);
    const totalAmount = items.reduce((sum, item) => sum + item.total, 0);
    const publicOrderNumber = await generateOrderNumber();

    const order = await OrderModel.create({
      cartId,
      publicOrderNumber,
      customerName,
      email,
      phone,
      address,
      items,
      totalQuantity,
      totalAmount,
      paymentStatus: "Pending",
      orderStatus: "Pending",
    });

    await CartModel.findOneAndDelete({ cartId });

    res.status(201).json({
      message: "Order placed successfully",
      order,
    });
  } catch (error) {
    console.error("Legacy checkout failed:", error?.name || "request error");
    res.status(500).json({
      message: "Unable to place order",
    });
  }
};

const checkout = createCheckoutHandler();

module.exports = { buildOrderItems, checkout, createCheckoutHandler };
