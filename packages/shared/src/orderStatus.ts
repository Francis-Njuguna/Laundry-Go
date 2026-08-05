// Order status enum — single source of truth shared by all apps and backend.
//
// Names follow the Phase 2 spec. Legacy SCREAMING_SNAKE values are mapped in
// ./deprecated-order-status, which exists only until the data migration has run.

export enum OrderStatus {
  Requested = "Requested",
  Accepted = "Accepted",
  RiderAssigned = "RiderAssigned",
  PickupEnRoute = "PickupEnRoute",
  ArrivedPickup = "ArrivedPickup",
  PickedUp = "PickedUp",
  AtLaundry = "AtLaundry",
  Washing = "Washing",
  Drying = "Drying",
  Ironing = "Ironing",
  ReadyForDelivery = "ReadyForDelivery",
  DeliveryEnRoute = "DeliveryEnRoute",
  Delivered = "Delivered",
  Completed = "Completed",
  Cancelled = "Cancelled",
  Rejected = "Rejected",
}

/** Every member, in lifecycle order. Useful for seeds, docs and exhaustive tests. */
export const ORDER_STATUSES: readonly OrderStatus[] = Object.freeze([
  OrderStatus.Requested,
  OrderStatus.Accepted,
  OrderStatus.RiderAssigned,
  OrderStatus.PickupEnRoute,
  OrderStatus.ArrivedPickup,
  OrderStatus.PickedUp,
  OrderStatus.AtLaundry,
  OrderStatus.Washing,
  OrderStatus.Drying,
  OrderStatus.Ironing,
  OrderStatus.ReadyForDelivery,
  OrderStatus.DeliveryEnRoute,
  OrderStatus.Delivered,
  OrderStatus.Completed,
  OrderStatus.Cancelled,
  OrderStatus.Rejected,
]);

/**
 * Legal forward moves.
 *
 * Two legs are deliberately direct rather than going through an extra tap:
 * `PickedUp → AtLaundry` (no separate in-transit-to-shop state) and
 * `DeliveryEnRoute → Delivered` (no separate arrived-at-dropoff state). Proof
 * capture rides on those transitions instead — see PROOF_REQUIRED_TRANSITIONS.
 *
 * `Delivered → Completed` is the settlement tail: it is only taken once the
 * order's Payment record reaches `paid`, so cash closes immediately on rider
 * confirmation and card/mobile-money closes when the provider settles.
 */
export const ORDER_STATUS_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  [OrderStatus.Requested]: [OrderStatus.Accepted, OrderStatus.Rejected, OrderStatus.Cancelled],
  [OrderStatus.Accepted]: [OrderStatus.RiderAssigned, OrderStatus.Cancelled],
  [OrderStatus.RiderAssigned]: [OrderStatus.PickupEnRoute, OrderStatus.Cancelled],
  [OrderStatus.PickupEnRoute]: [OrderStatus.ArrivedPickup],
  [OrderStatus.ArrivedPickup]: [OrderStatus.PickedUp],
  [OrderStatus.PickedUp]: [OrderStatus.AtLaundry],
  [OrderStatus.AtLaundry]: [OrderStatus.Washing],
  [OrderStatus.Washing]: [OrderStatus.Drying],
  [OrderStatus.Drying]: [OrderStatus.Ironing],
  [OrderStatus.Ironing]: [OrderStatus.ReadyForDelivery],
  [OrderStatus.ReadyForDelivery]: [OrderStatus.DeliveryEnRoute],
  [OrderStatus.DeliveryEnRoute]: [OrderStatus.Delivered],
  [OrderStatus.Delivered]: [OrderStatus.Completed],
  [OrderStatus.Completed]: [],
  [OrderStatus.Cancelled]: [],
  [OrderStatus.Rejected]: [],
};

/** Statuses from which an order can never move again. */
export const TERMINAL_ORDER_STATUSES: readonly OrderStatus[] = Object.freeze([
  OrderStatus.Completed,
  OrderStatus.Cancelled,
  OrderStatus.Rejected,
]);

export function isValidTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_STATUS_TRANSITIONS[from]?.includes(to) ?? false;
}

export function isTerminalStatus(status: OrderStatus): boolean {
  return TERMINAL_ORDER_STATUSES.includes(status);
}

/**
 * Statuses a rider is permitted to set on their own job. One shared list so the
 * server's 403 rule and the buttons the rider app renders cannot drift apart.
 */
export const RIDER_ALLOWED_STATUSES: readonly OrderStatus[] = Object.freeze([
  OrderStatus.PickupEnRoute,
  OrderStatus.ArrivedPickup,
  OrderStatus.PickedUp,
  OrderStatus.AtLaundry,
  OrderStatus.DeliveryEnRoute,
  OrderStatus.Delivered,
]);

/**
 * Statuses where the job is still the rider's responsibility — used to pick the
 * "current" job. The shop-side stages (washing through ironing) are included on
 * purpose: the rider still owns the order and has to come back for the delivery
 * leg, so it must not disappear from their screen halfway through.
 */
export const RIDER_ACTIVE_STATUSES: readonly OrderStatus[] = Object.freeze([
  OrderStatus.RiderAssigned,
  OrderStatus.PickupEnRoute,
  OrderStatus.ArrivedPickup,
  OrderStatus.PickedUp,
  OrderStatus.AtLaundry,
  OrderStatus.Washing,
  OrderStatus.Drying,
  OrderStatus.Ironing,
  OrderStatus.ReadyForDelivery,
  OrderStatus.DeliveryEnRoute,
]);

/** Statuses on the shop→customer return leg: proof photos here are delivery proof. */
export const DROPOFF_LEG_STATUSES: readonly OrderStatus[] = Object.freeze([
  OrderStatus.DeliveryEnRoute,
  OrderStatus.Delivered,
]);

/**
 * Transitions that will not be accepted without a proof photo, keyed by the
 * status being moved *to*. `Delivered` additionally accepts a handover code.
 *
 * These two entries are the whole proof surface: pickup proof on
 * `ArrivedPickup → PickedUp`, delivery proof on `DeliveryEnRoute → Delivered`.
 */
export const PROOF_REQUIRED_TRANSITIONS: readonly OrderStatus[] = Object.freeze([
  OrderStatus.PickedUp,
  OrderStatus.Delivered,
]);

export function requiresProof(to: OrderStatus): boolean {
  return PROOF_REQUIRED_TRANSITIONS.includes(to);
}

/**
 * How long a shop owner has to Accept/Reject a Requested order. Shared so the
 * countdown the owner sees and the server-side deadline agree on one number.
 */
export const ORDER_ACCEPT_WINDOW_SECONDS = 120;

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  [OrderStatus.Requested]: "Order Requested",
  [OrderStatus.Accepted]: "Order Accepted",
  [OrderStatus.RiderAssigned]: "Rider Assigned",
  [OrderStatus.PickupEnRoute]: "Rider On The Way",
  [OrderStatus.ArrivedPickup]: "Rider Arrived",
  [OrderStatus.PickedUp]: "Garments Picked Up",
  [OrderStatus.AtLaundry]: "At The Laundry",
  [OrderStatus.Washing]: "Washing",
  [OrderStatus.Drying]: "Drying",
  [OrderStatus.Ironing]: "Ironing",
  [OrderStatus.ReadyForDelivery]: "Ready for Delivery",
  [OrderStatus.DeliveryEnRoute]: "Rider On The Way to You",
  [OrderStatus.Delivered]: "Delivered",
  [OrderStatus.Completed]: "Completed",
  [OrderStatus.Cancelled]: "Cancelled",
  [OrderStatus.Rejected]: "Order Rejected",
};
