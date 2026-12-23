const { sendOrderNotification } = require("./whatsappService");
const { sendOrderEmailNotifications } = require("./emailService");
const { isPaymentVerified } = require("./orderState");

const safeErrorMessage = (error) =>
  String(error?.message || error || "Unknown notification error")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/(access[_-]?token\s*[:=]\s*)\S+/gi, "$1[redacted]")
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

const notifyPaidOrderSafely = async (order, options = {}) => {
  if (!isPaymentVerified(order)) {
    return {
      skipped: true,
      reason: "Payment is not verified",
    };
  }

  const [emailResult, whatsappResult] = await Promise.allSettled([
    sendOrderEmailNotifications(order, options),
    sendOrderNotification(order, options),
  ]);

  return {
    email:
      emailResult.status === "fulfilled"
        ? emailResult.value
        : { failed: 1, error: safeErrorMessage(emailResult.reason) },
    whatsapp:
      whatsappResult.status === "fulfilled"
        ? whatsappResult.value
        : { failed: 1, error: safeErrorMessage(whatsappResult.reason) },
  };
};

module.exports = { notifyOrderSafely, notifyPaidOrderSafely };
