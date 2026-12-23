const mongoose = require("mongoose");

const notificationSchema = new mongoose.Schema(
  {
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Order",
      required: true,
    },
    recipientPhone: {
      type: String,
      default: "",
      trim: true,
    },
    recipientEmail: {
      type: String,
      default: "",
      trim: true,
      lowercase: true,
    },
    recipientType: {
      type: String,
      enum: ["customer", "admin"],
      required: true,
    },
    channel: {
      type: String,
      enum: ["whatsapp", "email"],
      required: true,
      default: "whatsapp",
    },
    status: {
      type: String,
      enum: ["pending", "processing", "accepted", "sent", "delivered", "failed", "skipped"],
      required: true,
      default: "pending",
    },
    providerMessageId: {
      type: String,
      default: "",
    },
    errorMessage: {
      type: String,
      default: "",
    },
    sentAt: {
      type: Date,
      default: null,
    },
    acceptedAt: {
      type: Date,
      default: null,
    },
    deliveredAt: {
      type: Date,
      default: null,
    },
    attempts: {
      type: Number,
      default: 0,
    },
    lastAttemptAt: {
      type: Date,
      default: null,
    },
    nextRetryAt: {
      type: Date,
      default: null,
    },
    providerAccepted: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true }
);

notificationSchema.index(
  {
    orderId: 1,
    recipientPhone: 1,
    recipientEmail: 1,
    recipientType: 1,
    channel: 1,
  },
  { unique: true }
);

module.exports = mongoose.model("Notification", notificationSchema);
