const crypto = require("crypto");

const CART_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30;

const base64UrlEncode = (value) => Buffer.from(value).toString("base64url");
const base64UrlDecode = (value) => Buffer.from(value, "base64url").toString("utf8");

const getCartSessionSecret = (env = process.env) =>
  String(env.CART_SESSION_SECRET || env.JWT_SECRET || "").trim();

const sign = (value, secret) =>
  crypto.createHmac("sha256", secret).update(value).digest("base64url");

const createCartSessionToken = ({ env = process.env, now = Date.now } = {}) => {
  const secret = getCartSessionSecret(env);
  if (!secret) throw new Error("CART_SESSION_SECRET or JWT_SECRET is required");

  const payload = base64UrlEncode(JSON.stringify({
    cartId: crypto.randomUUID(),
    expiresAt: Math.floor(now() / 1000) + CART_TOKEN_TTL_SECONDS,
  }));
  return `${payload}.${sign(payload, secret)}`;
};

const verifyCartSessionToken = (token, { env = process.env, now = Date.now } = {}) => {
  const secret = getCartSessionSecret(env);
  if (!secret || typeof token !== "string") return null;

  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;

  const expected = Buffer.from(sign(payload, secret));
  const supplied = Buffer.from(signature);
  if (expected.length !== supplied.length || !crypto.timingSafeEqual(expected, supplied)) {
    return null;
  }

  try {
    const decoded = JSON.parse(base64UrlDecode(payload));
    if (!decoded.cartId || !decoded.expiresAt || decoded.expiresAt <= Math.floor(now() / 1000)) {
      return null;
    }
    return String(decoded.cartId);
  } catch {
    return null;
  }
};

const getCartIdFromRequest = (req, options = {}) =>
  verifyCartSessionToken(
    req.headers?.["x-cart-token"] || req.body?.cartToken || req.query?.cartToken,
    options
  );

module.exports = {
  CART_TOKEN_TTL_SECONDS,
  createCartSessionToken,
  getCartIdFromRequest,
  getCartSessionSecret,
  verifyCartSessionToken,
};
