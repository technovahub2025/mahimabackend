# Mahimy Foods backend

This is the API for the Mahimy Foods / Tuni Breads storefront. It owns MongoDB product prices, Razorpay payment verification, transactional email, and WhatsApp order notifications.

## Local development

1. Copy `.env.example` to `.env` and configure a development MongoDB database such as `mahimy_test`.
2. Keep `NODE_ENV=development` and use `FRONTEND_ORIGINS=http://localhost:3000`.
3. Start the API with `npm start`.
4. Run `npm test` for the mocked backend tests.

The frontend creates a signed guest cart session through `POST /api/cart/session`. The token is stored in browser local storage and is required for cart and checkout requests. No shared `default` guest cart is accepted.

## Production

Production startup validates the MongoDB target, live Razorpay key, webhook secret, admin credentials, HTTPS CORS origins, and enabled email/WhatsApp settings before listening. Configure the deployment provider from `.env.example`; never commit `.env` or put backend secrets in Vercel.

See:

- `PRODUCTION_DEPLOYMENT.md` for Render and Vercel setup.
- `WHATSAPP_SETUP.md` for the Meta templates and variable mapping.
- `PRODUCTION_CHECKLIST.md` for the launch gate.
- `INTEGRATIONS.md` for payment, email, and retry behavior.
