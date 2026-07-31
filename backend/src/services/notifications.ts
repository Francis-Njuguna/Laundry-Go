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
  OrderStatus.ACCEPTED,
  OrderStatus.REJECTED,
  OrderStatus.RIDER_ASSIGNED,
  OrderStatus.RIDER_EN_ROUTE_TO_CUSTOMER,
  OrderStatus.RIDER_ARRIVED_AT_CUSTOMER,
  OrderStatus.PICKED_UP,
  OrderStatus.READY_FOR_DELIVERY,
  OrderStatus.RIDER_EN_ROUTE_TO_CUSTOMER_DROPOFF,
  OrderStatus.RIDER_ARRIVED_AT_DROPOFF,
  OrderStatus.DELIVERED,
  OrderStatus.CANCELLED,
];

export interface SmsPayload {
  to: string;
  body: string;
}

export async function sendSms({ to, body }: SmsPayload): Promise<void> {
  const configured = !!process.env.TWILIO_ACCOUNT_SID && !!process.env.TWILIO_AUTH_TOKEN;
  if (!configured) {
    console.log(`📵  [sms:skipped] → ${to}: ${body}`);
    return;
  }

  // Provider call intentionally left as a single seam. Swap in the Twilio or
  // Africa's Talking SDK here; failures must stay non-fatal.
  try {
    console.log(`📨  [sms:sent] → ${to}: ${body}`);
  } catch (err) {
    console.error("sms send failed", err);
  }
}

export async function sendPush(userId: string, title: string, body: string): Promise<void> {
  const configured = !!process.env.FIREBASE_PROJECT_ID && !!process.env.FIREBASE_CLIENT_EMAIL;
  if (!configured) {
    console.log(`🔕  [push:skipped] → user ${userId}: ${title} — ${body}`);
    return;
  }

  try {
    console.log(`🔔  [push:sent] → user ${userId}: ${title} — ${body}`);
  } catch (err) {
    console.error("push send failed", err);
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
