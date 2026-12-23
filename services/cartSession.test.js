const assert = require("node:assert/strict");
const { test } = require("node:test");

const {
  createCartSessionToken,
  verifyCartSessionToken,
} = require("./cartSession");

const env = { CART_SESSION_SECRET: "local-test-cart-secret" };

test("two guest sessions receive isolated cart identities", () => {
  const firstToken = createCartSessionToken({ env, now: () => 1_000_000 });
  const secondToken = createCartSessionToken({ env, now: () => 1_000_000 });

  const firstCartId = verifyCartSessionToken(firstToken, { env, now: () => 1_000_001 });
  const secondCartId = verifyCartSessionToken(secondToken, { env, now: () => 1_000_001 });

  assert.ok(firstCartId);
  assert.ok(secondCartId);
  assert.notEqual(firstCartId, secondCartId);
  assert.equal(verifyCartSessionToken(firstToken, { env, now: () => 1_000_001 }), firstCartId);
});

test("tampered and expired cart sessions are rejected", () => {
  const token = createCartSessionToken({ env, now: () => 1_000_000 });
  const [payload] = token.split(".");

  assert.equal(
    verifyCartSessionToken(`${payload}.invalid`, { env, now: () => 1_000_001 }),
    null
  );
  assert.equal(
    verifyCartSessionToken(token, { env, now: () => (1_000_000 + 60 * 60 * 24 * 30) * 1000 }),
    null
  );
});
