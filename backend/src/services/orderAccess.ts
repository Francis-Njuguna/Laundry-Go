/**
 * Who is allowed to touch a given order.
 *
 * Lifted out of order.routes.ts because the payment endpoints need exactly the
 * same rule: settling an order is as sensitive as advancing it. Two copies of an
 * authorization check is one copy too many — the second one is where the hole
 * eventually opens.
 */
import { Shop } from "../models/Shop";
import { Rider } from "../models/Rider";
import type { IOrderDocument } from "../models/Order";

export interface ActingUser {
  userId: string;
  role: string;
}

/**
 * Confirms the caller is actually a party to this order (its customer, the owner of
 * its shop, or its assigned rider). Without this any logged-in user could drive
 * somebody else's order through the state machine.
 */
export async function assertOrderParticipant(
  order: Pick<IOrderDocument, "customerId" | "shopId" | "riderId">,
  user: ActingUser
): Promise<boolean> {
  if (user.role === "admin") return true;

  if (user.role === "customer") {
    return order.customerId.toString() === user.userId;
  }

  if (user.role === "owner") {
    const shop = await Shop.findOne({ _id: order.shopId, ownerId: user.userId }).select("_id");
    return !!shop;
  }

  if (user.role === "rider") {
    if (!order.riderId) return false;
    const rider = await Rider.findOne({ userId: user.userId }).select("_id");
    return !!rider && order.riderId.toString() === rider._id.toString();
  }

  return false;
}

/**
 * Who may take cash for an order. Deliberately narrower than
 * `assertOrderParticipant`: the customer is a participant but must not be able to
 * declare their own order paid.
 */
export async function assertMaySettlePayment(
  order: Pick<IOrderDocument, "customerId" | "shopId" | "riderId">,
  user: ActingUser
): Promise<boolean> {
  if (user.role === "customer") return false;
  return assertOrderParticipant(order, user);
}
