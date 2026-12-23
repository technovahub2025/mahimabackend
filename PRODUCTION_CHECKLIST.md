# Production checklist

## Required before launch

- [ ] Production MongoDB URI is configured in Render and targets the intended production database.
- [ ] Production MongoDB access has been verified separately with read-only credentials.
- [ ] `NODE_ENV=production` and HTTPS `FRONTEND_ORIGINS` are set.
- [ ] `JWT_SECRET`, `CART_SESSION_SECRET`, admin credentials, `RESEND_API_KEY`, and `ADMIN_EMAIL` are configured.
- [ ] Razorpay uses `rzp_live_` credentials and a configured webhook secret.
- [ ] Razorpay webhook URL and signature verification are tested without exposing secrets.
- [ ] Vercel has `REACT_APP_API_BASE_URL=https://<backend>/api`; no localhost URL remains in the production build.
- [ ] MongoDB contains real active Wheat Bread and White Bread records with the intended prices, stock, and image fields.
- [ ] Product listing and checkout have been verified against those real records; no hardcoded catalog is used.
- [ ] Two Meta templates are approved with the exact named parameter order in `WHATSAPP_SETUP.md`.
- [ ] Customer and admin template names, language, numbers, and approval gate are configured.
- [ ] Email customer/admin delivery and notification idempotency are verified.
- [ ] Admin login is configured; no hardcoded production account is used.
- [ ] Guest cart isolation is tested with two browsers or storage profiles.
- [ ] No test price, seed script, local retry flag, test payment key, or test database URI is present in production settings.

## Verification commands

```powershell
# backend
npm test

# frontend
npm test -- --watchAll=false --runInBand
npm run build
```

Tests mock MongoDB/provider boundaries. They do not send real email, WhatsApp, or payment requests and do not verify production records.

## Explicit limitations

The code cannot prove Meta template approval, Render/Vercel environment values, or production MongoDB contents from a local checkout. Those are manual deployment-owner checks. A passing local test suite is not sufficient to declare the live system ready.
