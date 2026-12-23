const Notification = require("../model/notificationmodel");

const DEFAULT_MAX_ATTEMPTS = 3;
const RETRYABLE_SKIPPED_MESSAGE = /^(WhatsApp notifications are disabled|WhatsApp configuration required:)/;

const getNotificationQuery = ({
  orderId,
  recipientPhone = "",
  recipientEmail = "",
  recipientType,
  channel,
}) => {
  const query = {
    orderId,
    recipientPhone,
    recipientType,
    channel,
  };
  const normalizedEmail = String(recipientEmail || "").toLowerCase();
  if (normalizedEmail) query.recipientEmail = normalizedEmail;
  return query;
};

const safeErrorMessage = (error) =>
  String(error?.message || error || "Unknown notification error")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/(access[_-]?token\s*[:=]\s*)\S+/gi, "$1[redacted]")
    .slice(0, 1000);

const claimNotification = async (
  details,
  {
    model = Notification,
    allowFailedRetry = false,
    allowSkippedRetry = false,
    maxAttempts = DEFAULT_MAX_ATTEMPTS,
  } = {}
) => {
  const query = getNotificationQuery(details);
  const existing = await model.findOne(query);

  if (existing) {
    if (["accepted", "sent", "delivered", "pending", "processing"].includes(existing.status)) {
      return { notification: existing, claimed: false, duplicate: true };
    }

    const retrySkipped =
      existing.status === "skipped" &&
      allowSkippedRetry &&
      RETRYABLE_SKIPPED_MESSAGE.test(String(existing.errorMessage || ""));
    const retryFailed =
      existing.status === "failed" &&
      allowFailedRetry &&
      existing.providerAccepted !== true;

    if (retrySkipped || retryFailed) {
      const expectedStatus = retrySkipped ? "skipped" : "failed";
      const result = await model.updateOne(
        {
          ...query,
          status: expectedStatus,
          ...(retrySkipped
            ? { errorMessage: { $regex: RETRYABLE_SKIPPED_MESSAGE } }
            : { providerAccepted: { $ne: true } }),
          $or: [
            { attempts: { $lt: maxAttempts } },
            { attempts: { $exists: false } },
          ],
        },
        {
          $set: {
            status: "processing",
            lastAttemptAt: new Date(),
            nextRetryAt: null,
            errorMessage: "",
          },
          $inc: { attempts: 1 },
        }
      );

      if (result.modifiedCount === 1 || result.nModified === 1) {
        return { notification: existing, claimed: true, duplicate: false };
      }
    }

    return { notification: existing, claimed: false, duplicate: true };
  }

  try {
    const notification = await model.create({
      ...query,
      status: "processing",
      attempts: 1,
      lastAttemptAt: new Date(),
    });

    return { notification, claimed: true, duplicate: false };
  } catch (error) {
    if (error?.code !== 11000) throw error;

    const concurrentNotification = await model.findOne(query);
    return {
      notification: concurrentNotification,
      claimed: false,
      duplicate: true,
    };
  }
};

const updateNotification = async (details, update, { model = Notification } = {}) => {
  await model.updateOne(getNotificationQuery(details), {
    $set: update,
  });
};

const markNotificationSkipped = async (
  details,
  errorMessage,
  options = {}
) => {
  const claim = await claimNotification(details, options);

  if (claim.claimed) {
    await updateNotification(
      details,
      {
        status: "skipped",
        errorMessage: safeErrorMessage(errorMessage),
        nextRetryAt: null,
      },
      options
    );
  }

  return claim;
};

module.exports = {
  DEFAULT_MAX_ATTEMPTS,
  claimNotification,
  getNotificationQuery,
  markNotificationSkipped,
  safeErrorMessage,
  updateNotification,
};
