# WhatsApp Cloud API setup

The backend sends server-side WhatsApp Cloud API template messages only after Razorpay verification marks an order `Paid` and `Confirmed`. Customer and admin notifications are tracked independently in the `notifications` collection.

## Production templates

Configure:

```text
WHATSAPP_CUSTOMER_TEMPLATE_NAME=mahimy_order_confirmation
WHATSAPP_ADMIN_TEMPLATE_NAME=mahimy_admin_order_alert
WHATSAPP_TEMPLATE_PARAMETER_FORMAT=NAMED
WHATSAPP_TEMPLATE_LANGUAGE=<exact Meta-approved language code>
WHATSAPP_TEMPLATE_APPROVED=true
```

`WHATSAPP_TEMPLATE_APPROVED` is a local safety gate only; it does not query Meta and must not be treated as evidence that Meta approved the template. Production startup rejects `hello_world` as an order template. `hello_world` remains available for local testing with `en_US` and no body parameters.

## Named variable mapping

| Recipient | Parameter order | Source |
| --- | --- | --- |
| Customer | `customer_name` | persisted `order.customerName`, fallback `Customer` |
| Customer | `order_id` | persisted `order._id` |
| Customer | `order_items` | all persisted item names and quantities, e.g. `Wheat Bread x 2, White Bread x 1` |
| Customer | `total_quantity` | sum of persisted item quantities |
| Customer | `total_amount` | verified Razorpay amount in INR, formatted with two decimals |
| Customer | `payment_status` | persisted `order.paymentStatus` |
| Customer | `order_status` | persisted `order.orderStatus` |
| Admin | `order_id` | persisted `order._id` |
| Admin | `customer_name` | persisted `order.customerName`, fallback `Customer` |
| Admin | `customer_phone` | persisted order phone, normalized to international digits |
| Admin | `delivery_address` | persisted `order.address`, fallback `Not provided` |
| Admin | `order_items` | all persisted item names and quantities |
| Admin | `total_quantity` | sum of persisted item quantities |
| Admin | `total_amount` | verified Razorpay amount in INR, formatted with two decimals |
| Admin | `payment_status` | persisted `order.paymentStatus` |
| Admin | `order_status` | persisted `order.orderStatus` |

For named templates, every body text parameter includes `parameter_name`. Customer messages go to the normalized order phone. Admin messages go to `WHATSAPP_ADMIN_PHONE_NUMBER`. Invalid numbers are recorded as `skipped`; they never cause checkout to fail.

## Tracking and retries

The unique tracking key is order, recipient phone/email, recipient type, and channel. WhatsApp records are independently claimed for customer and admin. `accepted` means Meta returned a message ID; it is not a delivered receipt. The backend does not mark a message delivered without a provider delivery event.

Failures and configuration skips are recorded without tokens. Attempts are capped. The local CLI retry requires all of the following:

```text
WHATSAPP_LOCAL_RETRY_ENABLED=true
LOCAL_MONGO_DATABASE_NAME=mahimy_test
```

The URI must explicitly contain that test database name. Run only from the backend directory:

```powershell
node retry-whatsapp-notification.js <paid-order-id>
```

The script verifies the database identity after connecting, requires a verified paid order, retries WhatsApp only, and refuses production-like environments. It does not resend successful email notifications.
