import { ORDER_STATUSES } from "../../contracts/types-and-events.js";

/**
 * P7 — Buyer email and registered web-push notifications.
 * [P7 → P5] Accepts committed order events; notification delivery never mutates orders.
 * AI-SCOPE: not agent-exposed
 */

const TRANSITIONS = new Set([
  "order_created",
  ORDER_STATUSES.RECEIPT_UPLOADED,
  ORDER_STATUSES.SELLER_CONFIRMED,
  ORDER_STATUSES.READY_OR_DELIVERING,
  ORDER_STATUSES.COMPLETED,
  ORDER_STATUSES.DISPUTED,
  ORDER_STATUSES.CANCELLED,
]);
const CHANNELS = new Set(["email", "web_push"]);
const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const SUBSCRIPTION_ID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function isSafeId(value) {
  return typeof value === "string" && /^[A-Za-z0-9._-]{1,128}$/.test(value);
}

function genericMessage(channel, transition) {
  if (channel === "web_push") {
    return {
      title: "Your order has an update",
      body:
        transition === "receipt_uploaded"
          ? "A payment receipt was uploaded. Sign in to your shop account to review your order."
          : "There is an update for an order. Sign in to your shop account to view it.",
    };
  }
  return {
    subject: "Your order has an update",
    body:
      transition === "receipt_uploaded"
        ? "A payment receipt was uploaded. Sign in to your shop account to review your order."
        : "There is an update for an order. Sign in to your shop account to view it.",
  };
}

function providerFailure(result) {
  const statusValue = Number(result?.status);
  const status = Number.isInteger(statusValue) ? statusValue : null;
  const explicitFail = result === false || result?.ok === false;
  if (!explicitFail && (result === true || result?.ok === true || (status !== null && status >= 200 && status < 300))) {
    return null;
  }
  return {
    retryable:
      status === null ||
      status === 0 ||
      status === 408 ||
      status === 425 ||
      status === 429 ||
      status >= 500,
    errorCode: status,
  };
}

/**
 * Create an injectable P7 delivery service; pass transports that run only in a trusted server.
 * Input event: { orderId, shopId, transition, channel, recipientEmail?, pushSubscriptionId?, preferences }.
 * Returns { dispatchOrderNotification(event) }; delivery results are { key, sent, deduplicated, retryable }.
 * Invalid events return errorCode 400; absent consent/address returns a skipped result.
 * [P7 → P5] AI-SCOPE: not agent-exposed
 */
export function createNotificationService({
  sendEmail,
  sendWebPush,
  notificationLog = new Map(),
} = {}) {
  if (!notificationLog || typeof notificationLog.get !== "function" || typeof notificationLog.set !== "function") {
    throw new TypeError("notificationLog must provide get() and set()");
  }

  const inFlight = new Set();

  /**
   * [P7 → P5] Dispatch one committed order transition on one explicitly-consented channel.
   * Input: P5 event plus channel-specific recipient and preferences.email/preferences.webPush.
   * Returns { key, sent, deduplicated, retryable } (optional skipped/reason or errorCode).
   * Errors: 400 invalid event/provider response; provider status is returned as errorCode.
   * AI-SCOPE: not agent-exposed
   */
  async function dispatchOrderNotification(event = {}) {
    if (!event || typeof event !== "object" || Array.isArray(event)) {
      return { key: null, sent: false, deduplicated: false, retryable: false, errorCode: 400 };
    }
    const { orderId, shopId, transition, channel } = event;
    if (
      !isSafeId(orderId) ||
      !isSafeId(shopId) ||
      !TRANSITIONS.has(transition) ||
      !CHANNELS.has(channel)
    ) {
      return { key: null, sent: false, deduplicated: false, retryable: false, errorCode: 400 };
    }

    const key = `${orderId}:${transition}:${channel}`;
    const consent = channel === "email" ? event.preferences?.email : event.preferences?.webPush;
    if (consent !== true) {
      return { key, sent: false, deduplicated: false, retryable: false, skipped: true, reason: "consent_required" };
    }

    let send;
    let recipient;
    if (channel === "email") {
      recipient = typeof event.recipientEmail === "string" ? event.recipientEmail.trim() : "";
      if (!EMAIL_PATTERN.test(recipient)) {
        return { key, sent: false, deduplicated: false, retryable: false, skipped: true, reason: "recipient_unavailable" };
      }
      send = sendEmail;
    } else {
      recipient =
        typeof event.pushSubscriptionId === "string" ? event.pushSubscriptionId.trim() : "";
      if (!SUBSCRIPTION_ID_PATTERN.test(recipient)) {
        return { key, sent: false, deduplicated: false, retryable: false, skipped: true, reason: "recipient_unavailable" };
      }
      send = sendWebPush;
    }

    if (typeof send !== "function") {
      return { key, sent: false, deduplicated: false, retryable: false, errorCode: "transport_unavailable" };
    }

    const prior = notificationLog.get(key);
    if (inFlight.has(key) || prior?.status === "sent" || (prior?.status === "failed" && !prior.retryable)) {
      return { key, sent: false, deduplicated: true, retryable: false };
    }

    const retryCount = (Number.isInteger(prior?.retryCount) ? prior.retryCount : 0) + 1;
    notificationLog.set(key, { status: "sending", retryCount });
    inFlight.add(key);

    try {
      const message = genericMessage(channel, transition);
      const result =
        channel === "email"
          ? await send({ to: recipient, ...message })
          : await send({ subscriptionId: recipient, ...message });
      const failure = providerFailure(result);
      if (failure) {
        notificationLog.set(key, { status: "failed", retryCount, retryable: failure.retryable });
        return {
          key,
          sent: false,
          deduplicated: false,
          retryable: failure.retryable,
          ...(failure.errorCode === null ? {} : { errorCode: failure.errorCode }),
        };
      }
      notificationLog.set(key, { status: "sent", retryCount, retryable: false });
      return { key, sent: true, deduplicated: false, retryable: false };
    } catch (error) {
      const failure = providerFailure({ status: error?.status });
      notificationLog.set(key, { status: "failed", retryCount, retryable: failure.retryable });
      return {
        key,
        sent: false,
        deduplicated: false,
        retryable: failure.retryable,
        ...(failure.errorCode === null ? {} : { errorCode: failure.errorCode }),
      };
    } finally {
      inFlight.delete(key);
    }
  }

  return { dispatchOrderNotification };
}
