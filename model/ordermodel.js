const mongoose = require("mongoose");

const orderItemSchema = new mongoose.Schema(
  {
    productId: {
      type: String,
      required: true,
    },
    name: {
      type: String,
      required: true,
    },
    description: {
      type: String,
      default: "",
    },
    price: {
      type: Number,
      required: true,
    },
    rating: {
      type: Number,
      default: 0,
    },
    category: {
      type: String,
      default: "",
    },
    image: {
      type: String,
      default: "",
    },
    quantity: {
      type: Number,
      required: true,
      min: 1,
    },
    trackInventory: {
      type: Boolean,
      default: true,
    },
    total: {
      type: Number,
      required: true,
    },
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    cartId: {
      type: String,
      default: undefined,
    },
    customerName: {
      type: String,
      required: true,
    },
    email: {
      type: String,
      default: "",
    },
    phone: {
      type: String,
      required: true,
    },
    address: {
      type: String,
      required: true,
    },
    items: {
      type: [orderItemSchema],
      default: [],
    },
    totalQuantity: {
      type: Number,
      required: true,
      default: 0,
    },
    totalAmount: {
      type: Number,
      required: true,
      default: 0,
    },
    checkoutId: {
      type: String,
      default: undefined,
      trim: true,
    },
    publicOrderNumber: {
      type: String,
      default: undefined,
      trim: true,
      unique: true,
      sparse: true,
    },
    paymentProvider: {
      type: String,
      enum: ["", "razorpay"],
      default: "",
    },
    razorpayOrderId: {
      type: String,
      default: undefined,
    },
    razorpayPaymentId: {
      type: String,
      default: undefined,
    },
    paymentAmount: {
      type: Number,
      default: null,
    },
    paymentCurrency: {
      type: String,
      default: "INR",
      trim: true,
    },
    paymentStatus: {
      type: String,
      enum: ["Pending", "Paid", "Failed", "Refunded"],
      default: "Pending",
    },
    paymentVerificationStatus: {
      type: String,
      enum: ["pending", "verified", "failed"],
      default: "pending",
    },
    paymentCreatedAt: {
      type: Date,
      default: null,
    },
    paymentVerifiedAt: {
      type: Date,
      default: null,
    },
    paymentFailedAt: {
      type: Date,
      default: null,
    },
    paymentFailureReason: {
      type: String,
      default: "",
    },
    inventoryDeducted: {
      type: Boolean,
      default: false,
    },
    webhookEventIds: {
      type: [String],
      default: [],
    },
    orderStatus: {
      type: String,
      enum: [
        "Pending",
        "Confirmed",
        "Processing",
        "Out For Delivery",
        "Delivered",
        "Cancelled",
      ],
      default: "Pending",
    },
  },
  { timestamps: true }
);

orderSchema.index({ checkoutId: 1 }, { unique: true, sparse: true });
orderSchema.index({ publicOrderNumber: 1 }, { unique: true, sparse: true });
orderSchema.index({ razorpayOrderId: 1 }, { unique: true, sparse: true });
orderSchema.index({ razorpayPaymentId: 1 }, { unique: true, sparse: true });

module.exports = mongoose.model("Order", orderSchema);
