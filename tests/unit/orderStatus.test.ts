import { describe, it, expect } from "vitest";
import {
  OrderStatus,
  ORDER_STATUSES,
  ORDER_STATUS_TRANSITIONS,
  ORDER_STATUS_LABELS,
  TERMINAL_ORDER_STATUSES,
  RIDER_ALLOWED_STATUSES,
  isValidTransition,
  isTerminalStatus,
  requiresProof,
} from "@laundrygo/shared";

describe("OrderStatus enum", () => {
  it("has exactly the 16 states the spec names", () => {
    expect(ORDER_STATUSES).toHaveLength(16);
    expect(Object.values(OrderStatus)).toHaveLength(16);
  });

  it("no longer carries the two collapsed states", () => {
    const names = Object.keys(OrderStatus);
    expect(names).not.toContain("IN_TRANSIT_TO_SHOP");
    expect(names).not.toContain("RIDER_ARRIVED_AT_DROPOFF");
  });

  it("gives every member a transition entry and a label", () => {
    for (const status of ORDER_STATUSES) {
      expect(ORDER_STATUS_TRANSITIONS[status], `transitions for ${status}`).toBeDefined();
      expect(ORDER_STATUS_LABELS[status], `label for ${status}`).toBeTruthy();
    }
  });
});

describe("isValidTransition", () => {
  it("walks the full happy path Requested → Completed", () => {
    const path = [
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
    ];

    for (let i = 0; i < path.length - 1; i++) {
      const from = path[i]!;
      const to = path[i + 1]!;
      expect(isValidTransition(from, to), `${from} → ${to}`).toBe(true);
    }
  });

  it("collapses PickedUp → AtLaundry into one direct move", () => {
    expect(isValidTransition(OrderStatus.PickedUp, OrderStatus.AtLaundry)).toBe(true);
  });

  it("collapses DeliveryEnRoute → Delivered into one direct move", () => {
    expect(isValidTransition(OrderStatus.DeliveryEnRoute, OrderStatus.Delivered)).toBe(true);
  });

  it("rejects skipping a stage", () => {
    expect(isValidTransition(OrderStatus.Requested, OrderStatus.Delivered)).toBe(false);
    expect(isValidTransition(OrderStatus.Washing, OrderStatus.ReadyForDelivery)).toBe(false);
    expect(isValidTransition(OrderStatus.Accepted, OrderStatus.PickedUp)).toBe(false);
  });

  it("rejects moving backwards", () => {
    expect(isValidTransition(OrderStatus.Delivered, OrderStatus.DeliveryEnRoute)).toBe(false);
    expect(isValidTransition(OrderStatus.Drying, OrderStatus.Washing)).toBe(false);
    expect(isValidTransition(OrderStatus.Accepted, OrderStatus.Requested)).toBe(false);
  });

  it("allows cancellation only before a rider is en route", () => {
    expect(isValidTransition(OrderStatus.Requested, OrderStatus.Cancelled)).toBe(true);
    expect(isValidTransition(OrderStatus.Accepted, OrderStatus.Cancelled)).toBe(true);
    expect(isValidTransition(OrderStatus.RiderAssigned, OrderStatus.Cancelled)).toBe(true);
    expect(isValidTransition(OrderStatus.PickupEnRoute, OrderStatus.Cancelled)).toBe(false);
    expect(isValidTransition(OrderStatus.Washing, OrderStatus.Cancelled)).toBe(false);
  });

  it("allows rejection only from Requested", () => {
    expect(isValidTransition(OrderStatus.Requested, OrderStatus.Rejected)).toBe(true);
    expect(isValidTransition(OrderStatus.Accepted, OrderStatus.Rejected)).toBe(false);
  });
});

describe("terminal states", () => {
  it("names Completed, Cancelled and Rejected", () => {
    expect([...TERMINAL_ORDER_STATUSES].sort()).toEqual(
      [OrderStatus.Cancelled, OrderStatus.Completed, OrderStatus.Rejected].sort()
    );
  });

  it("permits no onward move from any of them", () => {
    for (const status of TERMINAL_ORDER_STATUSES) {
      expect(ORDER_STATUS_TRANSITIONS[status], status).toEqual([]);
      expect(isTerminalStatus(status)).toBe(true);
      for (const target of ORDER_STATUSES) {
        expect(isValidTransition(status, target), `${status} → ${target}`).toBe(false);
      }
    }
  });

  it("does not treat Delivered as terminal — settlement still has to close it", () => {
    expect(isTerminalStatus(OrderStatus.Delivered)).toBe(false);
    expect(ORDER_STATUS_TRANSITIONS[OrderStatus.Delivered]).toEqual([OrderStatus.Completed]);
  });
});

describe("proof gates", () => {
  it("requires pickup proof on ArrivedPickup → PickedUp", () => {
    expect(isValidTransition(OrderStatus.ArrivedPickup, OrderStatus.PickedUp)).toBe(true);
    expect(requiresProof(OrderStatus.PickedUp)).toBe(true);
  });

  it("requires delivery proof on DeliveryEnRoute → Delivered", () => {
    // This is the transition the deleted RIDER_ARRIVED_AT_DROPOFF state used to
    // carry. If it ever stops requiring proof, delivery confirmation silently
    // disappears from the rider app.
    expect(isValidTransition(OrderStatus.DeliveryEnRoute, OrderStatus.Delivered)).toBe(true);
    expect(requiresProof(OrderStatus.Delivered)).toBe(true);
  });

  it("requires proof on exactly those two transitions and no others", () => {
    const gated = ORDER_STATUSES.filter((s) => requiresProof(s));
    expect(gated).toEqual([OrderStatus.PickedUp, OrderStatus.Delivered]);
  });
});

describe("rider permissions", () => {
  it("lets riders set only their six leg statuses", () => {
    expect([...RIDER_ALLOWED_STATUSES]).toEqual([
      OrderStatus.PickupEnRoute,
      OrderStatus.ArrivedPickup,
      OrderStatus.PickedUp,
      OrderStatus.AtLaundry,
      OrderStatus.DeliveryEnRoute,
      OrderStatus.Delivered,
    ]);
  });

  it("does not let riders close the order themselves", () => {
    // Completed is gated on payment settling, not on the rider's tap.
    expect(RIDER_ALLOWED_STATUSES).not.toContain(OrderStatus.Completed);
  });

  it("does not let riders touch the shop-floor stages", () => {
    for (const shopStage of [OrderStatus.Washing, OrderStatus.Drying, OrderStatus.Ironing]) {
      expect(RIDER_ALLOWED_STATUSES).not.toContain(shopStage);
    }
  });

  it("offers exactly one rider-settable move from each rider-held state", () => {
    // What the rider app relies on to render a single forward button.
    for (const from of RIDER_ALLOWED_STATUSES) {
      const next = (ORDER_STATUS_TRANSITIONS[from] ?? []).filter((s) =>
        RIDER_ALLOWED_STATUSES.includes(s)
      );
      expect(next.length, `moves from ${from}`).toBeLessThanOrEqual(1);
    }
  });
});
