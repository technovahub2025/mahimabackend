const Order = require("../model/ordermodel");
const Product = require("../model/productmodel");
const { calculateTrustedCart } = require("../services/orderPricingService");
const { getCartIdFromRequest } = require("../services/cartSession");
const { generatePublicOrderNumber } = require("../services/publicOrderNumberService");

// CREATE ORDER
const createOrderHandler = ({
  OrderModel = Order,
  ProductModel = Product,
  generateOrderNumber = generatePublicOrderNumber,
} = {}) => async (req, res) => {
  try {
    const {
      customerName,
      email = "",
      phone,
      address,
      items = [],
    } = req.body;
    const cartId = getCartIdFromRequest(req);

    if (!cartId || !customerName || !phone || !address || !/^[+\d\s()./-]{8,20}$/.test(String(phone)) || (email && !/^\S+@\S+\.\S+$/.test(String(email))) || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: "A valid cart session, customerName, phone, address, and items are required",
      });
    }

    const pricedCart = await calculateTrustedCart(items, { ProductModel });
    const publicOrderNumber = await generateOrderNumber();

    const order = await OrderModel.create({
      cartId,
      publicOrderNumber,
      customerName,
      email,
      phone,
      address,
      items: pricedCart.items,
      totalQuantity: pricedCart.totalQuantity,
      totalAmount: pricedCart.totalAmount,
      paymentStatus: "Pending",
      paymentVerificationStatus: "pending",
      orderStatus: "Pending",
    });

    res.status(201).json({
      success: true,
      message: "Order created successfully",
      data: order,
    });
  } catch (error) {
    console.error("Order creation failed:", error?.name || "request error");
    res.status(500).json({
      success: false,
      message: "Unable to create order",
    });
  }
};

const createOrder = createOrderHandler();

// GET ALL ORDERS
const getOrders = async (req, res) => {
  try {
    const orders = await Order.find().sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      count: orders.length,
      data: orders,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Unable to fetch orders",
    });
  }
};

// GET ORDER BY ID
const getOrderById = async (req, res) => {
  try {
    const order = await Order.findById(req.params.id);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    res.status(200).json({
      success: true,
      data: order,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Unable to fetch order",
    });
  }
};

// UPDATE ORDER
const updateOrder = async (req, res) => {
  try {
    const paymentFields = [
      "paymentProvider",
      "razorpayOrderId",
      "razorpayPaymentId",
      "paymentAmount",
      "paymentCurrency",
      "paymentStatus",
      "paymentVerificationStatus",
      "paymentCreatedAt",
      "paymentVerifiedAt",
      "paymentFailedAt",
      "paymentFailureReason",
      "webhookEventIds",
    ];
    if (paymentFields.some((field) => Object.prototype.hasOwnProperty.call(req.body || {}, field))) {
      return res.status(400).json({
        success: false,
        message: "Payment fields can only be changed by the payment verification workflow",
      });
    }

    const order = await Order.findByIdAndUpdate(
      req.params.id,
      req.body,
      {
        new: true,
        runValidators: true,
      }
    );

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    res.status(200).json({
      success: true,
      message: "Order updated successfully",
      data: order,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Unable to update order",
    });
  }
};

// UPDATE ORDER STATUS
const updateOrderStatus = async (req, res) => {
  try {
    const { orderStatus } = req.body;

    const order = await Order.findById(req.params.id);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    order.orderStatus = orderStatus;

    await order.save();

    res.status(200).json({
      success: true,
      message: "Order status updated successfully",
      data: order,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Unable to update order status",
    });
  }
};

// DELETE ORDER
const deleteOrder = async (req, res) => {
  try {
    const order = await Order.findByIdAndDelete(req.params.id);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    res.status(200).json({
      success: true,
      message: "Order deleted successfully",
      deletedOrderId: order._id,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Unable to delete order",
    });
  }
};

module.exports = {
  createOrder,
  createOrderHandler,
  getOrders,
  getOrderById,
  updateOrder,
  updateOrderStatus,
  deleteOrder,
};
