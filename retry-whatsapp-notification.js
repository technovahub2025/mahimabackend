const path = require("path");
const mongoose = require("mongoose");
const dotenv = require("dotenv");
const Order = require("./model/ordermodel");
const { isPaymentVerified } = require("./services/orderState");
const { sendOrderNotification } = require("./services/whatsappService");
const { getMongoDatabaseName, looksLikeTestDatabase } = require("./config/runtime");

const safeErrorMessage = (error) =>
  String(error?.message || error || "Unknown error")
    .replace(/mongodb(?:\+srv)?:\/\/\S+/gi, "mongodb://[redacted]")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .slice(0, 500);

dotenv.config({ path: path.resolve(__dirname, ".env") });

const orderId = process.argv[2];

const assertLocalOnly = () => {
  const environment = String(
    process.env.NODE_ENV || process.env.APP_ENV || process.env.ENVIRONMENT || ""
  ).toLowerCase();

  if (environment === "production" || environment === "prod" || process.env.RENDER || process.env.VERCEL) {
    throw new Error("Refusing to run the local WhatsApp retry in a production deployment");
  }

  if (String(process.env.WHATSAPP_LOCAL_RETRY_ENABLED || "").toLowerCase() !== "true") {
    throw new Error("Set WHATSAPP_LOCAL_RETRY_ENABLED=true in the local environment before running this script");
  }

  const expectedDatabaseName = String(
    process.env.LOCAL_MONGO_DATABASE_NAME || "mahimy_test"
  ).trim();
  const configuredDatabaseName = getMongoDatabaseName(process.env.MONGO_URI);
  if (
    !looksLikeTestDatabase(expectedDatabaseName) ||
    !configuredDatabaseName ||
    configuredDatabaseName !== expectedDatabaseName
  ) {
    throw new Error(
      "Refusing to run the local WhatsApp retry: MONGO_URI must explicitly target the configured test database"
    );
  }

  if (!orderId) throw new Error("Usage: node retry-whatsapp-notification.js <paid-order-id>");
};

const run = async () => {
  assertLocalOnly();
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is not configured");

  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 });
  try {
    if (
      mongoose.connection.name !==
      String(process.env.LOCAL_MONGO_DATABASE_NAME || "mahimy_test").trim() ||
      !looksLikeTestDatabase(mongoose.connection.name)
    ) {
      throw new Error("Refusing to run the local WhatsApp retry against a non-test database");
    }

    const order = await Order.findById(orderId);
    if (!order) throw new Error("Order not found");
    if (!isPaymentVerified(order)) {
      throw new Error("Refusing to retry WhatsApp: the order payment is not verified");
    }

    const result = await sendOrderNotification(order, {
      retryFailed: true,
      retrySkipped: true,
      logger: console,
    });

    console.log("WhatsApp retry result:", {
      orderId: String(order._id),
      sent: result.sent,
      failed: result.failed,
      skipped: result.skipped,
      duplicate: result.duplicate,
    });
  } finally {
    await mongoose.disconnect();
  }
};

run().catch((error) => {
  console.error(safeErrorMessage(error));
  process.exitCode = 1;
});
