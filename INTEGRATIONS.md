# Payment and notification setup

The backend keeps Razorpay secrets, SMTP credentials and WhatsApp credentials server-side. The frontend receives only the Razorpay `key_id`, amount, currency and Razorpay order ID.

## Flow

1. `POST /api/checkout` (also available as `POST /api/payments/create-order`) reads the server cart and trusted product prices.
2. The backend creates the internal order and a Razorpay order.
3. The frontend opens Razorpay Checkout.
4. `POST /api/payments/verify` validates the callback signature and retrieves the provider payment to confirm it is captured.
5. The backend atomically moves the order to `Paid`/`Confirmed`, clears the cart, and runs email and WhatsApp notifications.
6. `POST /api/payments/webhook` independently verifies raw-body webhook signatures and handles captured, failed, paid, authorized and duplicate events.

## Backend environment

Copy `.env.example` to `.env` in deployment configuration. Configure at minimum:

- `NODE_ENV=production`, `MONGO_URI`, `JWT_SECRET`, `CART_SESSION_SECRET`, `PORT`, and an HTTPS `FRONTEND_ORIGINS` allowlist
- `ADMIN_LOGIN_EMAIL` and `ADMIN_LOGIN_PASSWORD` for the existing admin login
- `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
- `MAIL_USER`, `MAIL_PASS`, and `ADMIN_EMAIL` for transactional email
- WhatsApp variables from `.env.example` after Meta template approval

`RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `MAIL_PASS` and `WHATSAPP_ACCESS_TOKEN` must never be placed in the frontend environment or returned by an API.

## Razorpay Dashboard

Configure a public HTTPS webhook URL:

```text
https://<backend-domain>/api/payments/webhook
```

Use the same value for `RAZORPAY_WEBHOOK_SECRET` and enable at least:

- `payment.captured`
- `payment.failed`
- `payment.authorized`
- `order.paid`

The receiver validates `X-Razorpay-Signature` against the raw request body and deduplicates `X-Razorpay-Event-Id` durably.

## Gmail SMTP

Use a Gmail App Password in `MAIL_PASS`; do not use the normal account password. Set `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, and `SMTP_SECURE=false` unless the provider configuration requires otherwise.

## Frontend deployment

For local development, the frontend defaults to `http://localhost:4000/api`. In Vercel, set the build-time variable `REACT_APP_API_BASE_URL` to the deployed backend API base URL, for example `https://<backend-domain>/api`. Do not put any backend secret, SMTP password, Razorpay secret or WhatsApp token in Vercel.

## Meta WhatsApp

Production uses two independent named templates: `WHATSAPP_CUSTOMER_TEMPLATE_NAME` and `WHATSAPP_ADMIN_TEMPLATE_NAME`. Set `WHATSAPP_TEMPLATE_PARAMETER_FORMAT=NAMED` and use the exact variable names and order documented in `WHATSAPP_SETUP.md`. Set `WHATSAPP_TEMPLATE_APPROVED=true` only as the local configuration gate after separately confirming approval in Meta; the flag is not proof of Meta approval. `hello_world` is supported only for explicit local testing and is rejected by production startup validation.

## Notification retries

Email and WhatsApp results are stored in the existing `notifications` collection. Failed records retain attempt counts and retry timestamps. An authenticated admin can retry failed notifications with:

```text
POST /api/orders/:orderId/notifications/retry
```

The retry path never retries records already marked sent, and it caps attempts at three per recipient/channel. Configuration-related WhatsApp skips can be retried after configuration is corrected.

For local testing without an admin account, use the non-public CLI retry script:

```text
$env:WHATSAPP_LOCAL_RETRY_ENABLED="true"
node retry-whatsapp-notification.js <paid-order-id>
```

The script refuses production environments, validates the order is paid and verified, retries only WhatsApp records, and never invokes the email service. It can retry configuration-skipped WhatsApp records after the configuration is corrected; sent records remain idempotently skipped.
