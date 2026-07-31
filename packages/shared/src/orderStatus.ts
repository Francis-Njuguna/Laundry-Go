// Order status enum — single source of truth shared by all apps and backend

export enum OrderStatus {
  REQUESTED = "REQUESTED",
  ACCEPTED = "ACCEPTED",
  REJECTED = "REJECTED",
  RIDER_ASSIGNED = "RIDER_ASSIGNED",
  RIDER_EN_ROUTE_TO_CUSTOMER = "RIDER_EN_ROUTE_TO_CUSTOMER",
  RIDER_ARRIVED_AT_CUSTOMER = "RIDER_ARRIVED_AT_CUSTOMER",
  PICKED_UP = "PICKED_UP",
  IN_TRANSIT_TO_SHOP = "IN_TRANSIT_TO_SHOP",
  DROPPED_AT_SHOP = "DROPPED_AT_SHOP",
  WASHING = "WASHING",
  DRYING = "DRYING",
  IRONING = "IRONING",
  READY_FOR_DELIVERY = "READY_FOR_DELIVERY",
  RIDER_EN_ROUTE_TO_CUSTOMER_DROPOFF = "RIDER_EN_ROUTE_TO_CUSTOMER_DROPOFF",
  RIDER_ARRIVED_AT_DROPOFF = "RIDER_ARRIVED_AT_DROPOFF",
  DELIVERED = "DELIVERED",
  CANCELLED = "CANCELLED",
}

export const ORDER_STATUS_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  [OrderStatus.REQUESTED]: [OrderStatus.ACCEPTED, OrderStatus.REJECTED, OrderStatus.CANCELLED],
  [OrderStatus.ACCEPTED]: [OrderStatus.RIDER_ASSIGNED, OrderStatus.CANCELLED],
  [OrderStatus.REJECTED]: [],
  [OrderStatus.RIDER_ASSIGNED]: [OrderStatus.RIDER_EN_ROUTE_TO_CUSTOMER, OrderStatus.CANCELLED],
  [OrderStatus.RIDER_EN_ROUTE_TO_CUSTOMER]: [OrderStatus.RIDER_ARRIVED_AT_CUSTOMER],
  [OrderStatus.RIDER_ARRIVED_AT_CUSTOMER]: [OrderStatus.PICKED_UP],
  [OrderStatus.PICKED_UP]: [OrderStatus.IN_TRANSIT_TO_SHOP],
  [OrderStatus.IN_TRANSIT_TO_SHOP]: [OrderStatus.DROPPED_AT_SHOP],
  [OrderStatus.DROPPED_AT_SHOP]: [OrderStatus.WASHING],
  [OrderStatus.WASHING]: [OrderStatus.DRYING],
  [OrderStatus.DRYING]: [OrderStatus.IRONING],
  [OrderStatus.IRONING]: [OrderStatus.READY_FOR_DELIVERY],
  [OrderStatus.READY_FOR_DELIVERY]: [OrderStatus.RIDER_EN_ROUTE_TO_CUSTOMER_DROPOFF],
  [OrderStatus.RIDER_EN_ROUTE_TO_CUSTOMER_DROPOFF]: [OrderStatus.RIDER_ARRIVED_AT_DROPOFF],
  [OrderStatus.RIDER_ARRIVED_AT_DROPOFF]: [OrderStatus.DELIVERED],
  [OrderStatus.DELIVERED]: [],
  [OrderStatus.CANCELLED]: [],
};

export function isValidTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_STATUS_TRANSITIONS[from]?.includes(to) ?? false;
}

/**
 * How long a shop owner has to Accept/Reject a REQUESTED order before the
 * dashboard flags it as overdue. Shared so the countdown the owner sees and any
 * future server-side auto-reject job agree on one deadline.
 */
export const ORDER_ACCEPT_WINDOW_SECONDS = 120;

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  [OrderStatus.REQUESTED]: "Order Requested",
  [OrderStatus.ACCEPTED]: "Order Accepted",
  [OrderStatus.REJECTED]: "Order Rejected",
  [OrderStatus.RIDER_ASSIGNED]: "Rider Assigned",
  [OrderStatus.RIDER_EN_ROUTE_TO_CUSTOMER]: "Rider On The Way",
  [OrderStatus.RIDER_ARRIVED_AT_CUSTOMER]: "Rider Arrived",
  [OrderStatus.PICKED_UP]: "Garments Picked Up",
  [OrderStatus.IN_TRANSIT_TO_SHOP]: "In Transit to Shop",
  [OrderStatus.DROPPED_AT_SHOP]: "Dropped at Shop",
  [OrderStatus.WASHING]: "Washing",
  [OrderStatus.DRYING]: "Drying",
  [OrderStatus.IRONING]: "Ironing",
  [OrderStatus.READY_FOR_DELIVERY]: "Ready for Delivery",
  [OrderStatus.RIDER_EN_ROUTE_TO_CUSTOMER_DROPOFF]: "Rider On The Way to You",
  [OrderStatus.RIDER_ARRIVED_AT_DROPOFF]: "Rider Arrived at Your Door",
  [OrderStatus.DELIVERED]: "Delivered",
  [OrderStatus.CANCELLED]: "Cancelled",
};
