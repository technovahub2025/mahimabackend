const { sendOrderNotification } = require("./whatsappService");

const safeErrorMessage = (error) =>
  String(error?.message || error || "Unknown notification error")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .slice(0, 500);

const notifyOrderSafely = async (order, send = sendOrderNotification) => {
  try {
    return await send(order);
  } catch (error) {
    console.error("WhatsApp order notification workflow failed", {
      orderId: String(order?._id || order?.id || ""),
      error: safeErrorMessage(error),
    });

    return {
      orderId: String(order?._id || order?.id || ""),
      failed: 1,
    };
  }
};

module.exports = { notifyOrderSafely };
