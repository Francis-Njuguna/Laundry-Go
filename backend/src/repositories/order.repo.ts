/**
 * Data access for orders. The only place in the codebase that issues Mongoose
 * queries against the Order collection.
 *
 * Services own the rules; this file owns the queries. Keeping the two apart is
 * what lets the accept-window sweep and the assignment logic be tested without a
 * live database standing in the way.
 */
import mongoose, { type FilterQuery } from "mongoose";
import { OrderStatus } from "@laundrygo/shared";
import { Order, type IOrderDocument } from "../models/Order";

/** Populates the joins every client screen needs, so callers cannot forget one. */
const CLIENT_POPULATE = [
  { path: "customerId", select: "name phone" },
  { path: "shopId", select: "name address location" },
  { path: "riderId", select: "vehicleType currentLocation" },
] as const;

export interface StatusChange {
  status: OrderStatus;
  changedBy: string;
  timestamp?: Date;
}

export async function findById(orderId: string): Promise<IOrderDocument | null> {
  if (!mongoose.isValidObjectId(orderId)) return null;
  return Order.findById(orderId);
}

export async function findByIdPopulated(orderId: string): Promise<IOrderDocument | null> {
  if (!mongoose.isValidObjectId(orderId)) return null;
  return Order.findById(orderId).populate([...CLIENT_POPULATE]);
}

export async function findForCustomer(
  customerId: string,
  limit = 50
): Promise<IOrderDocument[]> {
  return Order.find({ customerId })
    .sort({ createdAt: -1 })
    .limit(limit)
    .populate([...CLIENT_POPULATE]);
}

export async function findForShops(
  shopIds: string[],
  limit = 100
): Promise<IOrderDocument[]> {
  return Order.find({ shopId: { $in: shopIds } })
    .sort({ createdAt: -1 })
    .limit(limit)
    .populate([...CLIENT_POPULATE]);
}

export async function findForRider(
  riderId: string,
  limit = 20
): Promise<IOrderDocument[]> {
  return Order.find({ riderId })
    .sort({ createdAt: -1 })
    .limit(limit)
    .populate([...CLIENT_POPULATE]);
}

export async function findByShopIds(
  shopIds: mongoose.Types.ObjectId[] | string[]
): Promise<IOrderDocument[]> {
  return Order.find({ shopId: { $in: shopIds } }).select(
    "status price items createdAt paymentStatus"
  );
}

export async function findSettledForRider(riderId: string): Promise<IOrderDocument[]> {
  return Order.find({
    riderId,
    status: { $in: [OrderStatus.Delivered, OrderStatus.Completed] },
  })
    .select("price createdAt")
    .sort({ createdAt: -1 });
}

export async function create(data: Partial<IOrderDocument>): Promise<IOrderDocument> {
  return Order.create(data);
}

export async function save(order: IOrderDocument): Promise<IOrderDocument> {
  return order.save();
}

/**
 * Appends a status-history entry alongside the status itself. Every status write
 * goes through here so history can never silently diverge from the current state.
 */
export function applyStatus(order: IOrderDocument, change: StatusChange): void {
  order.status = change.status;
  order.statusHistory.push({
    status: change.status,
    changedBy: new mongoose.Types.ObjectId(change.changedBy),
    timestamp: change.timestamp ?? new Date(),
  });
}

/** Requested orders whose accept window has elapsed. Drives the auto-reject sweep. */
export async function findExpiredRequests(cutoff: Date): Promise<IOrderDocument[]> {
  return Order.find({
    status: OrderStatus.Requested,
    createdAt: { $lt: cutoff },
  });
}

export async function countBy(filter: FilterQuery<IOrderDocument>): Promise<number> {
  return Order.countDocuments(filter);
}

export async function findAll(limit = 200): Promise<IOrderDocument[]> {
  return Order.find().sort({ createdAt: -1 }).limit(limit).populate([...CLIENT_POPULATE]);
}
