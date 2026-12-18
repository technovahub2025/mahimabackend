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
    recipientType: {
      type: String,
      enum: ["customer", "admin"],
      required: true,
    },
    channel: {
      type: String,
      enum: ["whatsapp"],
      required: true,
      default: "whatsapp",
    },
    status: {
      type: String,
      enum: ["pending", "sent", "failed", "skipped"],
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
  },
  { timestamps: true }
);

notificationSchema.index(
  { orderId: 1, recipientPhone: 1, recipientType: 1, channel: 1 },
  { unique: true }
);

module.exports = mongoose.model("Notification", notificationSchema);
