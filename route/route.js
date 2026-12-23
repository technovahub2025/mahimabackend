const express = require("express");
const router = express.Router();

const register  = require("../controller/userregister");
const  login  = require("../controller/userlogin");
const { sendOtp } = require("../controller/sendotp");
const { verifyOtp } = require("../controller/verifyotp");
const authMiddleware = require("../middleware/authmiddleware");
const {
  addToCart,
  getCart,
  updateCartItem,
  clearCart,
  removeFromCart,
  createCartSession,
} = require("../controller/cartcontroller");
const upload = require("../middleware/upload");
const {
  createPaymentOrder,
  razorpayWebhook,
  retryOrderNotifications,
  verifyPayment,
} = require("../controller/paymentcontroller");
const adminlogin = require("../controller/adminlogin");
const { createProduct, getProducts } = require("../controller/productcontroller");
const { createRateLimiter } = require("../middleware/rateLimit");
const {
  createOrder,
  getOrders,
  getOrderById,
  updateOrder,
  updateOrderStatus,
  deleteOrder,
} = require("../controller/odercontroller");

const requireAdmin = (req, res, next) => {
  if (req.user?.role !== "admin") {
    return res.status(403).json({ message: "Admin access required" });
  }
  return next();
};

const loginRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 10, message: "Too many login attempts" });
const otpRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 5, message: "Too many OTP requests" });
const cartRateLimit = createRateLimiter({ windowMs: 60 * 1000, max: 60, message: "Too many cart requests" });
const checkoutRateLimit = createRateLimiter({ windowMs: 60 * 1000, max: 10, message: "Too many checkout attempts" });
const paymentRateLimit = createRateLimiter({ windowMs: 60 * 1000, max: 10, message: "Too many payment requests" });
const retryRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 5, message: "Too many notification retries" });
const uploadProductImage = (req, res, next) =>
  upload.single("image")(req, res, (error) => {
    if (error) return res.status(400).json({ message: "Product image upload is invalid" });
    return next();
  });

// Register Route
router.post("/userregister", register);

// Login Route
// Admin login is handled first; if not admin, it falls through to user login.
router.post("/login", loginRateLimit, adminlogin, login);


router.post("/sendotp", otpRateLimit, sendOtp);

router.post("/verifyotp", otpRateLimit, verifyOtp);
router.post(
  "/products",
  authMiddleware,
  requireAdmin,
  uploadProductImage,
  createProduct
);

router.get("/products", getProducts);
router.get("/getproducts", getProducts);

router.post("/cart/session", cartRateLimit, createCartSession);
router.post("/cart", cartRateLimit, addToCart);
router.get("/cart", cartRateLimit, getCart);
router.put("/cart/:productId", cartRateLimit, updateCartItem);
router.delete("/cart/:productId", cartRateLimit, removeFromCart);
router.delete("/cart", cartRateLimit, clearCart);

router.post("/checkout", checkoutRateLimit, createPaymentOrder);
router.post("/orders/checkout", checkoutRateLimit, createPaymentOrder);
router.post("/payments/create-order", checkoutRateLimit, createPaymentOrder);
router.post("/payments/verify", paymentRateLimit, verifyPayment);
router.post("/payments/webhook", paymentRateLimit, razorpayWebhook);
router.post("/orders", authMiddleware, createOrder);
router.post(
  "/orders/:id/notifications/retry",
  authMiddleware,
  requireAdmin,
  retryRateLimit,
  retryOrderNotifications
);
router.get("/orders", authMiddleware, requireAdmin, getOrders);
router.get("/orders/:id", authMiddleware, requireAdmin, getOrderById);
router.put("/orders/:id", authMiddleware, requireAdmin, updateOrder);
router.patch("/orders/:id/status", authMiddleware, requireAdmin, updateOrderStatus);
router.delete("/orders/:id", authMiddleware, requireAdmin, deleteOrder);


module.exports = router;
