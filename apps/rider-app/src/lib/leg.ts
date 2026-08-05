// RIDER_ALLOWED_STATUSES and RIDER_ACTIVE_STATUSES now live in @laundrygo/shared
// so the server's 403 rule and the buttons this app renders cannot drift apart.
import {
  OrderStatus,
  ORDER_STATUS_TRANSITIONS,
  RIDER_ALLOWED_STATUSES,
  requiresProof,
} from "@laundrygo/shared";

export { RIDER_ALLOWED_STATUSES, RIDER_ACTIVE_STATUSES } from "@laundrygo/shared";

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

/**
 * Wording and destination per status. Proof and OTP are no longer stored here —
 * they are derived in getLeg() from the transition being taken, so the two proof
 * points (pickup on `→ PickedUp`, delivery on `→ Delivered`) stay tied to the
 * shared table rather than to a status that might be renamed out from under them.
 */
const LEGS: Partial<Record<OrderStatus, Pick<Leg, "target" | "headline" | "actionLabel">>> = {
  [OrderStatus.RiderAssigned]: {
    target: "pickup",
    headline: "New job — head to the customer for pickup",
    actionLabel: "Start pickup trip",
  },
  [OrderStatus.PickupEnRoute]: {
    target: "pickup",
    headline: "On the way to collect the garments",
    actionLabel: "I've arrived at the customer",
  },
  [OrderStatus.ArrivedPickup]: {
    target: "pickup",
    headline: "At the customer — collect the garments",
    actionLabel: "Confirm pickup",
  },
  [OrderStatus.PickedUp]: {
    target: "shop",
    headline: "Garments collected — take them to the shop",
    actionLabel: "Drop off at the shop",
  },
  [OrderStatus.AtLaundry]: {
    target: "none",
    headline: "Dropped at the shop — waiting on cleaning",
    actionLabel: "",
  },
  [OrderStatus.Washing]: {
    target: "none",
    headline: "Shop is washing — you'll be pinged when it's ready",
    actionLabel: "",
  },
  [OrderStatus.Drying]: {
    target: "none",
    headline: "Shop is drying — you'll be pinged when it's ready",
    actionLabel: "",
  },
  [OrderStatus.Ironing]: {
    target: "none",
    headline: "Shop is ironing — you'll be pinged when it's ready",
    actionLabel: "",
  },
  [OrderStatus.ReadyForDelivery]: {
    target: "shop",
    headline: "Ready for delivery — collect from the shop",
    actionLabel: "Start delivery trip",
  },
  [OrderStatus.DeliveryEnRoute]: {
    target: "dropoff",
    headline: "On the way to deliver — hand the order over on arrival",
    actionLabel: "Confirm delivery",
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
  };

  const nextStatus =
    (ORDER_STATUS_TRANSITIONS[status] ?? []).find((s) =>
      RIDER_ALLOWED_STATUSES.includes(s)
    ) ?? null;

  // Proof rides on the transition, not on the status being left: confirming
  // pickup (→ PickedUp) needs a photo, confirming delivery (→ Delivered) needs a
  // photo and offers the handover code.
  return {
    ...base,
    nextStatus,
    requiresProof: nextStatus !== null && requiresProof(nextStatus),
    offersOtp: nextStatus === OrderStatus.Delivered,
  };
}

/** Shape getLegDestination needs: an order with its shop populated. */
export interface LegOrderLocations {
  pickup?: { address?: string; location?: { coordinates?: [number, number] } };
  dropoff?: { address?: string; location?: { coordinates?: [number, number] } };
  shopId?: { name?: string; location?: { coordinates?: [number, number] } } | string | null;
}

function shopOf(
  order: LegOrderLocations
): { name?: string; location?: { coordinates?: [number, number] } } | null {
  return typeof order.shopId === "object" ? order.shopId : null;
}

/** Picks the destination coordinates for a leg, in [lng, lat] GeoJSON order. */
export function getLegDestination(
  order: LegOrderLocations,
  target: LegTarget
): [number, number] | null {
  if (target === "pickup") return order.pickup?.location?.coordinates ?? null;
  if (target === "dropoff") return order.dropoff?.location?.coordinates ?? null;
  if (target === "shop") return shopOf(order)?.location?.coordinates ?? null;
  return null;
}

/** Human label for the leg destination, shown on the navigation panel. */
export function getLegDestinationLabel(order: LegOrderLocations, target: LegTarget): string {
  if (target === "pickup") return order.pickup?.address ?? "Customer pickup";
  if (target === "dropoff") return order.dropoff?.address ?? "Customer drop-off";
  if (target === "shop") return shopOf(order)?.name ?? "Laundry shop";
  return "";
}
