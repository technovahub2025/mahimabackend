# Production deployment

## Render backend

Create a backend service from `D:\mahimabackend` with `npm start`. Configure the following environment variables in Render without printing them in logs:

```text
NODE_ENV=production
MONGO_URI=<production MongoDB URI with the production database name>
PORT=<Render-provided port or 4000>
FRONTEND_ORIGINS=https://<vercel-frontend-domain>
JWT_SECRET=<random secret>
CART_SESSION_SECRET=<different random secret>
ADMIN_LOGIN_EMAIL=<admin email>
ADMIN_LOGIN_PASSWORD=<admin password>
RAZORPAY_KEY_ID=rzp_live_<live key id>
RAZORPAY_KEY_SECRET=<live key secret>
RAZORPAY_WEBHOOK_SECRET=<webhook secret>
MAIL_USER=<SMTP user>
MAIL_PASS=<SMTP app password>
ADMIN_EMAIL=<admin email>
WHATSAPP_ENABLED=false
WHATSAPP_ACCESS_TOKEN=<Meta token when enabled>
WHATSAPP_PHONE_NUMBER_ID=<Meta phone number id>
WHATSAPP_BUSINESS_ACCOUNT_ID=<Meta business account id if used>
WHATSAPP_API_VERSION=vXX.X
WHATSAPP_CUSTOMER_TEMPLATE_NAME=mahimy_order_confirmation
WHATSAPP_ADMIN_TEMPLATE_NAME=mahimy_admin_order_alert
WHATSAPP_TEMPLATE_PARAMETER_FORMAT=NAMED
WHATSAPP_TEMPLATE_LANGUAGE=<approved language code>
WHATSAPP_TEMPLATE_APPROVED=false
WHATSAPP_ADMIN_PHONE_NUMBER=<international admin number>
WHATSAPP_NOTIFY_CUSTOMER=true
WHATSAPP_NOTIFY_ADMIN=true
```

Use `WHATSAPP_ENABLED=true` only after the two templates are approved and the values have been checked in Meta. Production startup rejects `hello_world`, test Razorpay keys, test-like Mongo database names, missing webhook secrets, and non-HTTPS frontend origins.

## Vercel frontend

Set the build-time variable:

```text
REACT_APP_API_BASE_URL=https://<render-backend-domain>/api
```

Do not set `MONGO_URI`, Razorpay secrets, SMTP passwords, or WhatsApp access tokens in Vercel. Redeploy after changing this variable. Confirm the built browser requests use the Render URL, not localhost.

## Safe rollout

1. Verify production MongoDB credentials separately with read-only access; do not use the local `mahimy_test` URI for this check.
2. Deploy the backend with WhatsApp disabled and verify product listing, cart isolation, Razorpay live-mode configuration, and email.
3. Configure the Razorpay webhook URL as `https://<render-domain>/api/payments/webhook` and use the same webhook secret in Render.
4. Deploy the frontend with the Render API URL.
5. Confirm the exact Meta template names, language, named variables, and admin number before enabling WhatsApp.
6. Use a controlled low-risk live transaction only after all payment and notification checks pass.

Rollback means disabling WhatsApp, reverting the frontend deployment, or stopping the backend service. It does not modify orders, products, prices, or stock.
