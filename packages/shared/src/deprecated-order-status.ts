/**
 * TEMPORARY compatibility layer for the Phase 2 status rename.
 *
 * Maps the legacy SCREAMING_SNAKE values that exist in the database onto the
 * spec names in ./orderStatus. Consumed by scripts/migrate-order-status.ts and
 * its tests — nothing in the request path should import this.
 *
 * Delete this file once all four hold:
 *   1. the migration script has completed successfully,
 *   2. all automated tests pass,
 *   3. all existing orders have been migrated,
 *   4. no legacy status strings remain in the database.
 */

import { OrderStatus } from "./orderStatus";

/** Legacy enum values as they appear in stored documents. */
export type LegacyOrderStatus =
  | "REQUESTED"
  | "ACCEPTED"
  | "REJECTED"
  | "RIDER_ASSIGNED"
  | "RIDER_EN_ROUTE_TO_CUSTOMER"
  | "RIDER_ARRIVED_AT_CUSTOMER"
  | "PICKED_UP"
  | "IN_TRANSIT_TO_SHOP"
  | "DROPPED_AT_SHOP"
  | "WASHING"
  | "DRYING"
  | "IRONING"
  | "READY_FOR_DELIVERY"
  | "RIDER_EN_ROUTE_TO_CUSTOMER_DROPOFF"
  | "RIDER_ARRIVED_AT_DROPOFF"
  | "DELIVERED"
  | "CANCELLED";

/**
 * Legacy → spec mapping.
 *
 * Two legacy states collapse onto their predecessor's destination because the
 * extra tap they represented no longer exists:
 *   IN_TRANSIT_TO_SHOP      → AtLaundry-bound leg, folded into PickedUp
 *   RIDER_ARRIVED_AT_DROPOFF → Delivered-bound leg, folded into DeliveryEnRoute
 *
 * Collapsing onto the *earlier* state is deliberate: an order mid-leg has not
 * completed the leg, and moving it forward would skip the proof capture that
 * now rides on `PickedUp` and `Delivered`.
 */
export const LegacyToSpecStatus: Record<LegacyOrderStatus, OrderStatus> = {
  REQUESTED: OrderStatus.Requested,
  ACCEPTED: OrderStatus.Accepted,
  REJECTED: OrderStatus.Rejected,
  RIDER_ASSIGNED: OrderStatus.RiderAssigned,
  RIDER_EN_ROUTE_TO_CUSTOMER: OrderStatus.PickupEnRoute,
  RIDER_ARRIVED_AT_CUSTOMER: OrderStatus.ArrivedPickup,
  PICKED_UP: OrderStatus.PickedUp,
  IN_TRANSIT_TO_SHOP: OrderStatus.PickedUp,
  DROPPED_AT_SHOP: OrderStatus.AtLaundry,
  WASHING: OrderStatus.Washing,
  DRYING: OrderStatus.Drying,
  IRONING: OrderStatus.Ironing,
  READY_FOR_DELIVERY: OrderStatus.ReadyForDelivery,
  RIDER_EN_ROUTE_TO_CUSTOMER_DROPOFF: OrderStatus.DeliveryEnRoute,
  RIDER_ARRIVED_AT_DROPOFF: OrderStatus.DeliveryEnRoute,
  DELIVERED: OrderStatus.Delivered,
  CANCELLED: OrderStatus.Cancelled,
};

export const LEGACY_ORDER_STATUSES = Object.keys(LegacyToSpecStatus) as LegacyOrderStatus[];

export function isLegacyOrderStatus(value: string): value is LegacyOrderStatus {
  return Object.prototype.hasOwnProperty.call(LegacyToSpecStatus, value);
}

/**
 * Maps a stored value onto a spec status. Already-migrated values pass through,
 * which is what makes the migration script idempotent.
 */
export function toSpecStatus(value: string): OrderStatus | null {
  if (isLegacyOrderStatus(value)) return LegacyToSpecStatus[value];
  if (Object.prototype.hasOwnProperty.call(OrderStatus, value)) {
    return OrderStatus[value as keyof typeof OrderStatus];
  }
  return null;
}
