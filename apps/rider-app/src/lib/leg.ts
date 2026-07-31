import { OrderStatus, ORDER_STATUS_TRANSITIONS } from "@laundrygo/shared";

/**
 * Statuses a rider is permitted to set. Mirrors RIDER_ALLOWED_STATUSES in
 * backend/src/routes/rider.routes.ts — the server rejects anything else with a 403,
 * so keeping this list in sync is what stops the UI offering a button that 403s.
 */
export const RIDER_ALLOWED_STATUSES: OrderStatus[] = [
  OrderStatus.RIDER_EN_ROUTE_TO_CUSTOMER,
  OrderStatus.RIDER_ARRIVED_AT_CUSTOMER,
  OrderStatus.PICKED_UP,
  OrderStatus.IN_TRANSIT_TO_SHOP,
  OrderStatus.DROPPED_AT_SHOP,
  OrderStatus.RIDER_EN_ROUTE_TO_CUSTOMER_DROPOFF,
  OrderStatus.RIDER_ARRIVED_AT_DROPOFF,
  OrderStatus.DELIVERED,
];

/**
 * Statuses where the job is still the rider's responsibility — used to pick the
 * "current" job. The shop-side stages (washing through ironing) are included on
 * purpose: the rider still owns the order and has to come back for the delivery leg,
 * so it must not disappear from their screen halfway through.
 */
export const RIDER_ACTIVE_STATUSES: OrderStatus[] = [
  OrderStatus.RIDER_ASSIGNED,
  OrderStatus.RIDER_EN_ROUTE_TO_CUSTOMER,
  OrderStatus.RIDER_ARRIVED_AT_CUSTOMER,
  OrderStatus.PICKED_UP,
  OrderStatus.IN_TRANSIT_TO_SHOP,
  OrderStatus.DROPPED_AT_SHOP,
  OrderStatus.WASHING,
  OrderStatus.DRYING,
  OrderStatus.IRONING,
  OrderStatus.READY_FOR_DELIVERY,
  OrderStatus.RIDER_EN_ROUTE_TO_CUSTOMER_DROPOFF,
  OrderStatus.RIDER_ARRIVED_AT_DROPOFF,
];

/** Which end of the trip the rider is driving toward right now. */
export type LegTarget = "pickup" | "shop" | "dropoff" | "none";

export interface Leg {
  /** Where to navigate. "none" means the job is parked with the shop. */
  target: LegTarget;
  /** Short line describing the current leg. */
  headline: string;
  /** The one status the rider may set next, or null if it is the shop's move. */
  nextStatus: OrderStatus | null;
  /** Label for the advance button. */
  actionLabel: string;
  /** Whether the advance needs a proof photo before it will submit. */
  requiresProof: boolean;
  /** Whether to offer the handover code field (delivery confirmation only). */
  offersOtp: boolean;
}

const LEGS: Partial<Record<OrderStatus, Omit<Leg, "nextStatus">>> = {
  [OrderStatus.RIDER_ASSIGNED]: {
    target: "pickup",
    headline: "New job — head to the customer for pickup",
    actionLabel: "Start pickup trip",
    requiresProof: false,
    offersOtp: false,
  },
  [OrderStatus.RIDER_EN_ROUTE_TO_CUSTOMER]: {
    target: "pickup",
    headline: "On the way to collect the garments",
    actionLabel: "I've arrived at the customer",
    requiresProof: false,
    offersOtp: false,
  },
  [OrderStatus.RIDER_ARRIVED_AT_CUSTOMER]: {
    target: "pickup",
    headline: "At the customer — collect the garments",
    actionLabel: "Confirm pickup",
    requiresProof: true,
    offersOtp: false,
  },
  [OrderStatus.PICKED_UP]: {
    target: "shop",
    headline: "Garments collected — take them to the shop",
    actionLabel: "Head to the shop",
    requiresProof: false,
    offersOtp: false,
  },
  [OrderStatus.IN_TRANSIT_TO_SHOP]: {
    target: "shop",
    headline: "Carrying the garments to the shop",
    actionLabel: "Drop off at the shop",
    requiresProof: false,
    offersOtp: false,
  },
  [OrderStatus.DROPPED_AT_SHOP]: {
    target: "none",
    headline: "Dropped at the shop — waiting on cleaning",
    actionLabel: "",
    requiresProof: false,
    offersOtp: false,
  },
  [OrderStatus.WASHING]: {
    target: "none",
    headline: "Shop is washing — you'll be pinged when it's ready",
    actionLabel: "",
    requiresProof: false,
    offersOtp: false,
  },
  [OrderStatus.DRYING]: {
    target: "none",
    headline: "Shop is drying — you'll be pinged when it's ready",
    actionLabel: "",
    requiresProof: false,
    offersOtp: false,
  },
  [OrderStatus.IRONING]: {
    target: "none",
    headline: "Shop is ironing — you'll be pinged when it's ready",
    actionLabel: "",
    requiresProof: false,
    offersOtp: false,
  },
  [OrderStatus.READY_FOR_DELIVERY]: {
    target: "shop",
    headline: "Ready for delivery — collect from the shop",
    actionLabel: "Start delivery trip",
    requiresProof: false,
    offersOtp: false,
  },
  [OrderStatus.RIDER_EN_ROUTE_TO_CUSTOMER_DROPOFF]: {
    target: "dropoff",
    headline: "On the way to deliver",
    actionLabel: "I've arrived at the drop-off",
    requiresProof: false,
    offersOtp: false,
  },
  [OrderStatus.RIDER_ARRIVED_AT_DROPOFF]: {
    target: "dropoff",
    headline: "At the drop-off — hand the order over",
    actionLabel: "Confirm delivery",
    requiresProof: true,
    offersOtp: true,
  },
};

/**
 * Resolves the current leg for a job.
 *
 * The next status is derived from the shared transition table intersected with what
 * riders are allowed to set, so the button can never offer a move the backend will
 * reject — the leg table only supplies the wording and the destination.
 */
export function getLeg(status: OrderStatus): Leg {
  const base = LEGS[status] ?? {
    target: "none" as LegTarget,
    headline: "Nothing to do on this job right now",
    actionLabel: "",
    requiresProof: false,
    offersOtp: false,
  };

  const nextStatus =
    (ORDER_STATUS_TRANSITIONS[status] ?? []).find((s) =>
      RIDER_ALLOWED_STATUSES.includes(s)
    ) ?? null;

  return { ...base, nextStatus };
}

/** Picks the destination coordinates for a leg, in [lng, lat] GeoJSON order. */
export function getLegDestination(
  order: any,
  target: LegTarget
): [number, number] | null {
  if (target === "pickup") return order?.pickup?.location?.coordinates ?? null;
  if (target === "dropoff") return order?.dropoff?.location?.coordinates ?? null;
  if (target === "shop") return order?.shopId?.location?.coordinates ?? null;
  return null;
}

/** Human label for the leg destination, shown on the navigation panel. */
export function getLegDestinationLabel(order: any, target: LegTarget): string {
  if (target === "pickup") return order?.pickup?.address ?? "Customer pickup";
  if (target === "dropoff") return order?.dropoff?.address ?? "Customer drop-off";
  if (target === "shop") return order?.shopId?.name ?? "Laundry shop";
  return "";
}
