const Cart = require("../model/cartmodel");
const Product = require("../model/productmodel");
const mongoose = require("mongoose");
const { hasInsufficientStock } = require("../services/inventoryService");
const { createCartSessionToken, getCartIdFromRequest } = require("../services/cartSession");

const normalizeQuantity = (quantity) => {
  const parsed = Number(quantity);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 100 ? parsed : null;
};

const getCartId = (req, options = {}) => getCartIdFromRequest(req, options);

const requireCartId = (req, res) => {
  const cartId = getCartId(req);
  if (!cartId) {
    res.status(400).json({ message: "A valid cart session is required" });
    return null;
  }
  return cartId;
};

const createCartSession = (req, res) => {
  try {
    return res.status(201).json({
      success: true,
      cartToken: createCartSessionToken(),
    });
  } catch {
    return res.status(503).json({ message: "Cart sessions are unavailable" });
  }
};

const getCartSummary = (cart) => {
  const items = cart?.items || [];

  const totalQuantity = items.reduce(
    (sum, item) => sum + item.quantity,
    0
  );

  const totalAmount = items.reduce(
    (sum, item) => sum + item.price * item.quantity,
    0
  );

  return {
    items,
    totalQuantity,
    totalAmount,
  };
};

const validateProductPayload = (body) => {
  const { productId } = body || {};

  if (!productId) {
    return "productId is required";
  }

  if (typeof productId !== "string" || productId.length > 100) {
    return "Product ID is invalid";
  }

  return null;
};

// --------------------------------------------------
// ADD TO CART
// --------------------------------------------------
const addToCart = async (req, res) => {
  try {
    const cartId = requireCartId(req, res);
    if (!cartId) return;
    const validationError = validateProductPayload(req.body);

    if (validationError) {
      return res.status(400).json({
        message: validationError,
      });
    }

    const { productId } = req.body;

    const quantity = normalizeQuantity(req.body.quantity);
    if (!quantity) {
      return res.status(400).json({ message: "Quantity must be an integer from 1 to 100" });
    }
    if (!mongoose.isValidObjectId(productId)) {
      return res.status(400).json({ message: "Product ID is invalid" });
    }

    const product = await Product.findById(productId).maxTimeMS(10000);
    if (!product || product.isActive === false) {
      return res.status(404).json({ message: "Product is no longer available" });
    }
    if (hasInsufficientStock(product, quantity)) {
      return res.status(409).json({ message: "Insufficient product stock" });
    }

    let cart = await Cart.findOne({ cartId }).maxTimeMS(10000);

    if (!cart) {
      cart = new Cart({
        cartId,
        items: [
          {
            productId: String(product._id),
            name: product.productName,
            description: product.description || "",
            price: Number(product.price),
            rating: Number(product.rating) || 0,
            category: product.category || "",
            image: product.image || "",
            quantity,
            trackInventory: product.trackInventory !== false,
          },
        ],
      });
    } else {
      const index = cart.items.findIndex(
        (item) => item.productId === String(productId)
      );

      if (index > -1) {
        if (hasInsufficientStock(product, cart.items[index].quantity + quantity)) {
          return res.status(409).json({ message: "Insufficient product stock" });
        }
        cart.items[index].quantity += quantity;
      } else {
        cart.items.push({
          productId: String(product._id),
          name: product.productName,
          description: product.description || "",
          price: Number(product.price),
          rating: Number(product.rating) || 0,
          category: product.category || "",
          image: product.image || "",
          quantity,
          trackInventory: product.trackInventory !== false,
        });
      }
    }

    await cart.save();

    res.status(200).json({
      message: "Added to cart",
      cart: getCartSummary(cart),
    });
  } catch (error) {
    console.error("Add to cart error:", error?.name || "request error");

    res.status(500).json({
      message: "Unable to add item to cart",
    });
  }
};

// --------------------------------------------------
// GET CART
// --------------------------------------------------
const getCart = async (req, res) => {
  try {
    const cartId = requireCartId(req, res);
    if (!cartId) return;

    const cart = await Cart.findOne({ cartId }).maxTimeMS(10000);

    if (!cart) {
      return res.status(200).json({
        message: "Cart is empty",
        cart: {
          items: [],
          totalQuantity: 0,
          totalAmount: 0,
        },
      });
    }

    res.status(200).json({
      message: "Cart fetched successfully",
      cart: getCartSummary(cart),
    });
  } catch (error) {
    console.error("Get cart error:", error?.name || "request error");

    res.status(500).json({
      message: "Unable to fetch cart",
    });
  }
};

// --------------------------------------------------
// UPDATE CART ITEM
// --------------------------------------------------
const updateCartItem = async (req, res) => {
  try {
    const cartId = requireCartId(req, res);
    if (!cartId) return;
    const { productId } = req.params;

    const quantity = normalizeQuantity(req.body.quantity);
    if (!quantity) {
      return res.status(400).json({ message: "Quantity must be an integer from 1 to 100" });
    }
    if (!mongoose.isValidObjectId(productId)) {
      return res.status(400).json({ message: "Product ID is invalid" });
    }
    const product = await Product.findById(productId).maxTimeMS(10000);
    if (!product || product.isActive === false) {
      return res.status(404).json({ message: "Product is no longer available" });
    }
    if (hasInsufficientStock(product, quantity)) {
      return res.status(409).json({ message: "Insufficient product stock" });
    }

    const cart = await Cart.findOne({ cartId }).maxTimeMS(10000);

    if (!cart) {
      return res.status(404).json({
        message: "Cart not found",
      });
    }

    const item = cart.items.find(
      (entry) => entry.productId === String(productId)
    );

    if (!item) {
      return res.status(404).json({
        message: "Cart item not found",
      });
    }

    item.quantity = quantity;

    await cart.save();

    res.status(200).json({
      message: "Cart item updated",
      cart: getCartSummary(cart),
    });
  } catch (error) {
    console.error("Update cart error:", error?.name || "request error");

    res.status(500).json({
      message: "Unable to update cart",
    });
  }
};

// --------------------------------------------------
// REMOVE FROM CART
// --------------------------------------------------
const removeFromCart = async (req, res) => {
  try {
    const cartId = requireCartId(req, res);
    if (!cartId) return;
    const { productId } = req.params;

    const cart = await Cart.findOne({ cartId }).maxTimeMS(10000);

    if (!cart) {
      return res.status(404).json({
        message: "Cart not found",
      });
    }

    cart.items = cart.items.filter(
      (item) => item.productId !== String(productId)
    );

    await cart.save();

    res.status(200).json({
      message: "Removed from cart",
      cart: getCartSummary(cart),
    });
  } catch (error) {
    console.error("Remove cart error:", error?.name || "request error");

    res.status(500).json({
      message: "Unable to remove cart item",
    });
  }
};

// --------------------------------------------------
// CLEAR CART
// --------------------------------------------------
const clearCart = async (req, res) => {
  try {
    const cartId = requireCartId(req, res);
    if (!cartId) return;

    await Cart.findOneAndDelete({ cartId }).maxTimeMS(10000);

    res.status(200).json({
      message: "Cart cleared",
      cart: {
        items: [],
        totalQuantity: 0,
        totalAmount: 0,
      },
    });
  } catch (error) {
    console.error("Clear cart error:", error?.name || "request error");

    res.status(500).json({
      message: "Unable to clear cart",
    });
  }
};

module.exports = {
  addToCart,
  createCartSession,
  getCartId,
  getCart,
  updateCartItem,
  removeFromCart,
  clearCart,
};
