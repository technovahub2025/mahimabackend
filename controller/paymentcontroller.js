const crypto = require("crypto");
const Cart = require("../model/cartmodel");
const Order = require("../model/ordermodel");
const Product = require("../model/productmodel");
const PaymentEvent = require("../model/paymenteventmodel");
const {
  getRazorpayConfig,
  getRazorpayMissingConfiguration,
} = require("../config/razorpay");
const { calculateTrustedCart } = require("../services/orderPricingService");
const { createRazorpayClient, safeErrorMessage } = require("../services/razorpayService");
const { isPaymentVerified } = require("../services/orderState");
const { notifyPaidOrderSafely } = require("../services/orderNotificationWorkflow");
const { getCartIdFromRequest } = require("../services/cartSession");
const { generatePublicOrderNumber } = require("../services/publicOrderNumberService");
const {
  decrementInventoryForOrder,
  restoreInventoryReservations,
} = require("../services/inventoryService");

const getCartId = (req) => getCartIdFromRequest(req);
const isValidEmail = (value) => !value || /^\S+@\S+\.\S+$/.test(value);
const isValidPhone = (value) => /^[+\d\s()./-]{8,20}$/.test(value);

const sameCustomer = (order, details) =>
  order.customerName === details.customerName &&
  order.email === details.email &&
  order.phone === details.phone &&
  order.address === details.address;

const paymentDetails = (order, razorpayClient) => ({
  keyId: razorpayClient.config.keyId,
  razorpayOrderId: order.razorpayOrderId,
  amount: order.paymentAmount,
  currency: order.paymentCurrency,
});

const createPaymentOrderHandler = ({
  CartModel = Cart,
  OrderModel = Order,
  ProductModel = Product,
  razorpayClient = createRazorpayClient(),
  generateOrderNumber = generatePublicOrderNumber,
} = {}) => async (req, res) => {
  try {
    const cartId = getCartId(req);
    if (!cartId) {
      return res.status(400).json({ message: "A valid cart session is required" });
    }
    const details = {
      customerName: String(req.body?.customerName || "").trim(),
      email: String(req.body?.email || "").trim().toLowerCase(),
      phone: String(req.body?.phone || "").trim(),
      address: String(req.body?.address || "").trim(),
    };
    const requestedCheckoutId = String(req.body?.checkoutId || "").trim();
    const checkoutId = requestedCheckoutId || crypto.randomUUID();

    if (!details.customerName || !details.phone || !details.address) {
      return res.status(400).json({ message: "customerName, phone, and address are required" });
    }
    if (!isValidPhone(details.phone) || !isValidEmail(details.email)) {
      return res.status(400).json({ message: "Customer contact details are invalid" });
    }

    const existing = await OrderModel.findOne({ checkoutId });
    if (existing) {
      if (!sameCustomer(existing, details)) {
        return res.status(409).json({ message: "Checkout session does not match the existing order" });
      }
      if (isPaymentVerified(existing)) {
        return res.status(200).json({
          success: true,
          message: "Payment already verified",
          order: existing,
        });
      }
      if (existing.razorpayOrderId && ["Pending", "Failed"].includes(existing.paymentStatus)) {
        const reopenedOrder =
          existing.paymentStatus === "Failed"
            ? await OrderModel.findByIdAndUpdate(
                existing._id,
                {
                  paymentStatus: "Pending",
                  paymentVerificationStatus: "pending",
                  paymentFailureReason: "",
                  paymentFailedAt: null,
                },
                { new: true, runValidators: true }
              )
            : existing;
        return res.status(200).json({
          success: true,
          message: "Payment order already created",
          order: reopenedOrder || existing,
          payment: paymentDetails(reopenedOrder || existing, razorpayClient),
        });
      }
      if (existing.paymentStatus === "Failed" && !existing.razorpayOrderId) {
        const reopenedOrder = await OrderModel.findByIdAndUpdate(
          existing._id,
          {
            paymentStatus: "Pending",
            paymentVerificationStatus: "pending",
            paymentFailureReason: "",
            paymentFailedAt: null,
          },
          { new: true, runValidators: true }
        );
        try {
          const gatewayOrder = await razorpayClient.createOrder({
            amount: reopenedOrder.paymentAmount,
            currency: reopenedOrder.paymentCurrency,
            receipt: String(reopenedOrder._id),
            notes: { internal_order_id: String(reopenedOrder._id) },
          });
          if (!gatewayOrder?.id) throw new Error("Razorpay did not return an order id");
          const updatedOrder = await OrderModel.findByIdAndUpdate(
            reopenedOrder._id,
            { razorpayOrderId: gatewayOrder.id, paymentCreatedAt: new Date() },
            { new: true, runValidators: true }
          );
          return res.status(200).json({
            success: true,
            message: "Payment order recreated",
            order: updatedOrder || reopenedOrder,
            payment: paymentDetails(updatedOrder || { ...reopenedOrder, razorpayOrderId: gatewayOrder.id }, razorpayClient),
          });
        } catch (error) {
          await OrderModel.findByIdAndUpdate(existing._id, {
            paymentStatus: "Failed",
            paymentVerificationStatus: "failed",
            paymentFailedAt: new Date(),
            paymentFailureReason: safeErrorMessage(error),
          });
          throw error;
        }
      }
      return res.status(409).json({
        message: "This checkout session cannot be reused; please start checkout again",
      });
    }

    const missingConfiguration = getRazorpayMissingConfiguration(razorpayClient.config);
    if (missingConfiguration.length > 0) {
      return res.status(503).json({
        message: `Razorpay configuration required: ${missingConfiguration.join(", ")}`,
      });
    }

    const cart = await CartModel.findOne({ cartId });
    const pricedCart = await calculateTrustedCart(cart?.items, { ProductModel });
    const publicOrderNumber = await generateOrderNumber();
    const order = await OrderModel.create({
      cartId,
      checkoutId,
      publicOrderNumber,
      ...details,
      items: pricedCart.items,
      totalQuantity: pricedCart.totalQuantity,
      totalAmount: pricedCart.totalAmount,
      paymentProvider: "razorpay",
      paymentAmount: pricedCart.paymentAmount,
      paymentCurrency: razorpayClient.config.currency || getRazorpayConfig().currency,
      paymentStatus: "Pending",
      paymentVerificationStatus: "pending",
      orderStatus: "Pending",
      paymentCreatedAt: new Date(),
    });

    let gatewayOrder;
    try {
      gatewayOrder = await razorpayClient.createOrder({
        amount: order.paymentAmount,
        currency: order.paymentCurrency,
        receipt: String(order._id),
        notes: { internal_order_id: String(order._id) },
      });
      if (!gatewayOrder?.id) throw new Error("Razorpay did not return an order id");
    } catch (error) {
      await OrderModel.findByIdAndUpdate(order._id, {
        paymentStatus: "Failed",
        paymentVerificationStatus: "failed",
        paymentFailedAt: new Date(),
        paymentFailureReason: safeErrorMessage(error),
      });
      throw error;
    }

    const updatedOrder = await OrderModel.findByIdAndUpdate(
      order._id,
      {
        razorpayOrderId: gatewayOrder.id,
        paymentCreatedAt: new Date(),
      },
      { new: true, runValidators: true }
    );

    return res.status(201).json({
      success: true,
      message: "Payment order created",
      order: updatedOrder || order,
      payment: paymentDetails(updatedOrder || { ...order, razorpayOrderId: gatewayOrder.id }, razorpayClient),
    });
  } catch (error) {
    const message = safeErrorMessage(error);
    const status = /configuration required|unavailable|returned HTTP/i.test(message) ? 502 : 400;
    return res.status(status).json({ message });
  }
};

const markPaymentFailed = async ({
  order,
  paymentId = "",
  reason = "Payment failed",
  webhookEventId,
  OrderModel = Order,
}) => {
  const update = {
    paymentStatus: "Failed",
    paymentVerificationStatus: "failed",
    paymentFailedAt: new Date(),
    paymentFailureReason: String(reason).slice(0, 1000),
  };
  if (paymentId) update.razorpayPaymentId = paymentId;
  const updateOperation = { $set: update };
  if (webhookEventId) updateOperation.$addToSet = { webhookEventIds: webhookEventId };
  return OrderModel.findOneAndUpdate(
    { _id: order._id, paymentStatus: { $ne: "Paid" } },
    updateOperation,
    { new: true, runValidators: true }
  );
};

const completePaidOrder = async ({
  order,
  paymentId = "",
  webhookEventId,
  OrderModel = Order,
  CartModel = Cart,
  ProductModel = Product,
  notify = notifyPaidOrderSafely,
}) => {
  if (isPaymentVerified(order)) {
    return { order, alreadyPaid: true };
  }

  const inventoryReservation = await decrementInventoryForOrder(order, { ProductModel });
  const update = {
    paymentStatus: "Paid",
    paymentVerificationStatus: "verified",
    paymentVerifiedAt: new Date(),
    paymentFailureReason: "",
    orderStatus: "Confirmed",
    inventoryDeducted: inventoryReservation.deducted,
  };
  if (paymentId) update.razorpayPaymentId = paymentId;
  const updateOperation = { $set: update };
  if (webhookEventId) updateOperation.$addToSet = { webhookEventIds: webhookEventId };
  let updatedOrder;
  try {
    updatedOrder = await OrderModel.findOneAndUpdate(
      { _id: order._id, paymentStatus: { $ne: "Paid" } },
      updateOperation,
      { new: true, runValidators: true }
    );
  } catch (error) {
    await restoreInventoryReservations(inventoryReservation.reservations, { ProductModel });
    throw error;
  }

  if (!updatedOrder) {
    await restoreInventoryReservations(inventoryReservation.reservations, { ProductModel });
    const currentOrder = await OrderModel.findById(order._id);
    return { order: currentOrder, alreadyPaid: isPaymentVerified(currentOrder) };
  }

  try {
    await CartModel.findOneAndDelete({ cartId: updatedOrder.cartId });
  } catch {
    // The paid order remains authoritative; a later cart refresh can clear this stale cart.
  }
  try {
    await notify(updatedOrder);
  } catch {
    // Payment state is authoritative; notification providers are independent side effects.
  }
  return { order: updatedOrder, alreadyPaid: false };
};

const validateProviderPayment = (providerPayment, order) => {
  if (!providerPayment || providerPayment.order_id !== order.razorpayOrderId) {
    throw new Error("Razorpay payment is not linked to this order");
  }
  if (Number(providerPayment.amount) !== Number(order.paymentAmount)) {
    throw new Error("Razorpay payment amount does not match the order");
  }
  if (String(providerPayment.currency) !== String(order.paymentCurrency)) {
    throw new Error("Razorpay payment currency does not match the order");
  }
};

const requireWebhookPaymentEntity = (paymentEntity, expectedStatus) => {
  if (!paymentEntity || typeof paymentEntity !== "object") {
    throw new Error("Razorpay webhook payment entity is required");
  }
  if (paymentEntity.status !== expectedStatus) {
    throw new Error(`Razorpay webhook payment status must be ${expectedStatus}`);
  }
  if (!String(paymentEntity.id || "").trim() || !String(paymentEntity.order_id || "").trim()) {
    throw new Error("Razorpay webhook payment id and order id are required");
  }
  if (paymentEntity.amount === undefined || paymentEntity.currency === undefined) {
    throw new Error("Razorpay webhook payment amount and currency are required");
  }
};

const requireWebhookOrderEntity = (orderEntity) => {
  if (!orderEntity || typeof orderEntity !== "object") {
    throw new Error("Razorpay webhook order entity is required");
  }
  if (orderEntity.status !== "paid") {
    throw new Error("Razorpay webhook order status must be paid");
  }
  if (!String(orderEntity.id || "").trim()) {
    throw new Error("Razorpay webhook order id is required");
  }
};

const verifyPaymentHandler = ({
  OrderModel = Order,
  CartModel = Cart,
  ProductModel = Product,
  razorpayClient = createRazorpayClient(),
  notify = notifyPaidOrderSafely,
} = {}) => async (req, res) => {
  try {
    const {
      orderId,
      razorpay_order_id: razorpayOrderId,
      razorpay_payment_id: razorpayPaymentId,
      razorpay_signature: signature,
    } = req.body || {};
    if (!orderId || !razorpayOrderId || !razorpayPaymentId || !signature) {
      return res.status(400).json({ success: false, message: "Payment verification fields are required" });
    }

    const order = await OrderModel.findById(orderId);
    if (!order) return res.status(404).json({ success: false, message: "Order not found" });
    if (isPaymentVerified(order)) {
      return res.status(200).json({ success: true, message: "Payment already verified", order });
    }
    if (order.razorpayOrderId !== razorpayOrderId) {
      return res.status(400).json({ success: false, message: "Payment order mismatch" });
    }
    if (!razorpayClient.verifyCheckoutSignature({
      razorpayOrderId,
      razorpayPaymentId,
      signature,
    })) {
      return res.status(400).json({ success: false, message: "Invalid payment signature" });
    }

    const providerPayment = await razorpayClient.getPayment(razorpayPaymentId);
    validateProviderPayment(providerPayment, order);
    if (providerPayment.status === "failed") {
      await markPaymentFailed({
        order,
        paymentId: razorpayPaymentId,
        reason: providerPayment.error_description || "Payment failed",
        OrderModel,
      });
      return res.status(402).json({ success: false, message: "Payment failed" });
    }
    if (providerPayment.status !== "captured") {
      return res.status(202).json({
        success: false,
        message: "Payment is awaiting capture confirmation",
        paymentStatus: "Pending",
        order,
      });
    }

    const result = await completePaidOrder({
      order,
      paymentId: razorpayPaymentId,
      OrderModel,
      CartModel,
      ProductModel,
      notify,
    });
    return res.status(200).json({
      success: true,
      message: result.alreadyPaid ? "Payment already verified" : "Payment verified successfully",
      order: result.order,
    });
  } catch (error) {
    return res.status(400).json({ success: false, message: safeErrorMessage(error) });
  }
};

const claimWebhookEvent = async (eventId, eventType, { PaymentEventModel = PaymentEvent } = {}) => {
  const existing = await PaymentEventModel.findOne({ eventId });
  if (existing) {
    if (existing.status === "processed" || existing.status === "processing") {
      return { record: existing, duplicate: true };
    }
    await PaymentEventModel.updateOne(
      { eventId, status: "failed" },
      { $set: { status: "processing", errorMessage: "" } }
    );
    return { record: existing, duplicate: false };
  }

  try {
    return {
      record: await PaymentEventModel.create({ eventId, eventType, status: "processing" }),
      duplicate: false,
    };
  } catch (error) {
    if (error?.code !== 11000) throw error;
    return { record: await PaymentEventModel.findOne({ eventId }), duplicate: true };
  }
};

const processWebhookPayload = async ({
  payload,
  eventId,
  OrderModel = Order,
  CartModel = Cart,
  ProductModel = Product,
  PaymentEventModel = PaymentEvent,
  notify = notifyPaidOrderSafely,
}) => {
  const paymentEntity = payload?.payload?.payment?.entity || null;
  const orderEntity = payload?.payload?.order?.entity || null;
  const eventType = String(payload?.event || "");

  if (eventType === "payment.captured") {
    requireWebhookPaymentEntity(paymentEntity, "captured");
  } else if (eventType === "payment.failed") {
    requireWebhookPaymentEntity(paymentEntity, "failed");
  } else if (eventType === "order.paid") {
    requireWebhookOrderEntity(orderEntity);
    requireWebhookPaymentEntity(paymentEntity, "captured");
    if (paymentEntity.order_id !== orderEntity.id) {
      throw new Error("Razorpay webhook payment and order do not match");
    }
  }

  const razorpayOrderId = paymentEntity?.order_id || orderEntity?.id;
  const paymentId = paymentEntity?.id || "";

  if (!razorpayOrderId) {
    await PaymentEventModel.updateOne(
      { eventId },
      { $set: { status: "processed", processedAt: new Date() } }
    );
    return { ignored: true };
  }
  const order = await OrderModel.findOne({ razorpayOrderId });
  if (!order) throw new Error("Order for Razorpay webhook was not found");

  const providerAmount = paymentEntity?.amount ?? orderEntity?.amount;
  const providerCurrency = paymentEntity?.currency ?? orderEntity?.currency;
  if (["payment.failed", "payment.captured", "order.paid"].includes(eventType)) {
    validateProviderPayment(
      {
        order_id: razorpayOrderId,
        amount: providerAmount,
        currency: providerCurrency,
      },
      order
    );
  }

  if (eventType === "payment.failed") {
    const updated = await markPaymentFailed({
      order,
      paymentId,
      reason: paymentEntity?.error_description || "Payment failed",
      webhookEventId: eventId,
      OrderModel,
    });
    await PaymentEventModel.updateOne(
      { eventId },
      { $set: { status: "processed", orderId: order._id, processedAt: new Date() } }
    );
    return { order: updated || order, failed: true };
  }

  if (eventType === "payment.captured" || eventType === "order.paid") {
    const result = await completePaidOrder({
      order,
      paymentId,
      webhookEventId: eventId,
      OrderModel,
      CartModel,
      ProductModel,
      notify,
    });
    await PaymentEventModel.updateOne(
      { eventId },
      { $set: { status: "processed", orderId: order._id, processedAt: new Date() } }
    );
    return result;
  }

  await PaymentEventModel.updateOne(
    { eventId },
    { $set: { status: "processed", orderId: order._id, processedAt: new Date() } }
  );
  return { ignored: true, order };
};

const webhookHandler = ({
  OrderModel = Order,
  CartModel = Cart,
  ProductModel = Product,
  PaymentEventModel = PaymentEvent,
  razorpayClient = createRazorpayClient(),
  notify = notifyPaidOrderSafely,
} = {}) => async (req, res) => {
  const rawBody = Buffer.isBuffer(req.body) ? req.body : req.rawBody;
  const signature = req.headers["x-razorpay-signature"];
  if (!rawBody || !razorpayClient.verifyWebhookSignature({ rawBody, signature })) {
    return res.status(400).json({ success: false, message: "Invalid webhook signature" });
  }

  let payload;
  try {
    payload = JSON.parse(rawBody.toString("utf8"));
  } catch {
    return res.status(400).json({ success: false, message: "Invalid webhook payload" });
  }

  const eventId =
    req.headers["x-razorpay-event-id"] ||
    crypto.createHash("sha256").update(rawBody).digest("hex");
  const eventType = String(payload?.event || "unknown");

  try {
    const claim = await claimWebhookEvent(eventId, eventType, { PaymentEventModel });
    if (claim.duplicate) return res.status(200).json({ success: true, duplicate: true });
    const result = await processWebhookPayload({
      payload,
      eventId,
      OrderModel,
      CartModel,
      ProductModel,
      PaymentEventModel,
      notify,
    });
    return res.status(200).json({ success: true, result: { ignored: Boolean(result?.ignored) } });
  } catch (error) {
    await PaymentEventModel.updateOne(
      { eventId },
      { $set: { status: "failed", errorMessage: safeErrorMessage(error) } }
    );
    return res.status(500).json({ success: false, message: "Webhook processing failed" });
  }
};

const retryOrderNotifications = async (req, res) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ message: "Order not found" });
    if (!isPaymentVerified(order)) {
      return res.status(409).json({ message: "Notifications are available only for verified payments" });
    }
    const result = await notifyPaidOrderSafely(order, { retryFailed: true });
    return res.status(200).json({ success: true, result });
  } catch {
    return res.status(500).json({ success: false, message: "Notification retry failed" });
  }
};

const createPaymentOrder = createPaymentOrderHandler();
const verifyPayment = verifyPaymentHandler();
const razorpayWebhook = webhookHandler();

module.exports = {
  claimWebhookEvent,
  completePaidOrder,
  createPaymentOrder,
  createPaymentOrderHandler,
  markPaymentFailed,
  processWebhookPayload,
  razorpayWebhook,
  retryOrderNotifications,
  validateProviderPayment,
  verifyPayment,
  verifyPaymentHandler,
  webhookHandler,
};
