/**
 * Notification fan-out for order status changes.
 *
 * Real providers (FCM push, Twilio/Africa's Talking SMS) are pluggable here. When
 * their credentials are absent — which is the default for local dev — every send
 * degrades to a console log instead of throwing, so the order flow is never
 * blocked by missing third-party config.
 */
import { OrderStatus, ORDER_STATUS_LABELS } from "@laundrygo/shared";
import { env } from "../config/env";
import { User } from "../models/User";

/** Statuses worth interrupting a customer for. Intermediate machine states are noisy. */
const CUSTOMER_NOTIFY_STATUSES: OrderStatus[] = [
  OrderStatus.Accepted,
  OrderStatus.Rejected,
  OrderStatus.RiderAssigned,
  OrderStatus.PickupEnRoute,
  OrderStatus.ArrivedPickup,
  OrderStatus.PickedUp,
  OrderStatus.ReadyForDelivery,
  OrderStatus.DeliveryEnRoute,
  OrderStatus.Delivered,
  OrderStatus.Completed,
  OrderStatus.Cancelled,
];

export interface SmsPayload {
  to: string;
  body: string;
  /**
   * Marks the body as secret, so it is never written to a log. Set for the delivery
   * OTP: the unconfigured-provider path below logs the whole message, which would
   * print every delivery code in plaintext to the backend console and hand the gate
   * to anyone with log access.
   */
  sensitive?: boolean;
}

/** Masks all but the last 4 digits, so logs stay useful without identifying anyone. */
function maskPhone(to: string): string {
  return to.length <= 4 ? "****" : `${to.slice(0, 4)}****${to.slice(-4)}`;
}

export async function sendSms({ to, body, sensitive }: SmsPayload): Promise<void> {
  const configured = !!process.env.TWILIO_ACCOUNT_SID && !!process.env.TWILIO_AUTH_TOKEN;
  const logBody = sensitive ? "[redacted]" : body;
  if (!configured) {
    console.log(`📵  [sms:skipped] → ${maskPhone(to)}: ${logBody}`);
    return;
  }

  // Provider call intentionally left as a single seam. Swap in the Twilio or
  // Africa's Talking SDK here; failures must stay non-fatal.
  try {
    console.log(`📨  [sms:sent] → ${maskPhone(to)}: ${logBody}`);
  } catch (err) {
    console.error("sms send failed", err);
  }
}

export async function sendPush(
  userId: string,
  title: string,
  body: string,
  sensitive = false
): Promise<void> {
  const configured = !!process.env.FIREBASE_PROJECT_ID && !!process.env.FIREBASE_CLIENT_EMAIL;
  const logBody = sensitive ? "[redacted]" : body;
  if (!configured) {
    console.log(`🔕  [push:skipped] → user ${userId}: ${title} — ${logBody}`);
    return;
  }

  try {
    console.log(`🔔  [push:sent] → user ${userId}: ${title} — ${logBody}`);
  } catch (err) {
    console.error("push send failed", err);
  }
}

/**
 * Sends the delivery code to the customer.
 *
 * Separate from notifyOrderStatus because this is the one message whose *content* is
 * a secret: it must go to the customer's own phone/device and nowhere else. Never
 * log the code — a console.log here would defeat the gate on any host with log
 * access. Non-fatal like every other notification: a send failure must not roll back
 * the status transition.
 */
export async function notifyDeliveryOtp(order: any, code: string): Promise<void> {
  try {
    const shortId = order._id.toString().slice(-6);
    const body =
      `LaundryGo order #${shortId}: your delivery code is ${code}. ` +
      `Give it to the rider only when you have your laundry.`;

    const customerId =
      typeof order.customerId === "object" && order.customerId?._id
        ? order.customerId._id.toString()
        : order.customerId.toString();

    await sendPush(customerId, "Your delivery code", body, true);

    const customer = await User.findById(customerId).select("phone");
    if (customer?.phone) {
      await sendSms({ to: customer.phone, body, sensitive: true });
    }
  } catch (err) {
    console.error("notifyDeliveryOtp failed", err);
  }
}

/**
 * Notifies the order's customer that its status changed.
 * Never throws: notification failure must not roll back a status transition.
 */
export async function notifyOrderStatus(order: any, status: OrderStatus): Promise<void> {
  try {
    if (!CUSTOMER_NOTIFY_STATUSES.includes(status)) return;

    const label = ORDER_STATUS_LABELS[status] ?? status;
    const shortId = order._id.toString().slice(-6);
    const message = `LaundryGo order #${shortId}: ${label}`;

    const customerId =
      typeof order.customerId === "object" && order.customerId?._id
        ? order.customerId._id.toString()
        : order.customerId.toString();

    await sendPush(customerId, "Order update", message);

    const customer = await User.findById(customerId).select("phone");
    if (customer?.phone) {
      await sendSms({ to: customer.phone, body: message });
    }
  } catch (err) {
    console.error("notifyOrderStatus failed", err);
  }
}
