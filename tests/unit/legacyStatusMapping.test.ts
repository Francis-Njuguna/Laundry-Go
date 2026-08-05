import { describe, it, expect } from "vitest";
import {
  OrderStatus,
  LegacyToSpecStatus,
  LEGACY_ORDER_STATUSES,
  isLegacyOrderStatus,
  toSpecStatus,
} from "@laundrygo/shared";

describe("LegacyToSpecStatus", () => {
  it("covers all 17 legacy values", () => {
    expect(LEGACY_ORDER_STATUSES).toHaveLength(17);
  });

  it("maps every legacy value onto a real spec status", () => {
    const spec = new Set<string>(Object.values(OrderStatus));
    for (const legacy of LEGACY_ORDER_STATUSES) {
      expect(spec.has(LegacyToSpecStatus[legacy]), `${legacy} maps into the enum`).toBe(true);
    }
  });

  it("maps the straightforward renames one-for-one", () => {
    expect(LegacyToSpecStatus.REQUESTED).toBe(OrderStatus.Requested);
    expect(LegacyToSpecStatus.ACCEPTED).toBe(OrderStatus.Accepted);
    expect(LegacyToSpecStatus.REJECTED).toBe(OrderStatus.Rejected);
    expect(LegacyToSpecStatus.RIDER_ASSIGNED).toBe(OrderStatus.RiderAssigned);
    expect(LegacyToSpecStatus.RIDER_EN_ROUTE_TO_CUSTOMER).toBe(OrderStatus.PickupEnRoute);
    expect(LegacyToSpecStatus.RIDER_ARRIVED_AT_CUSTOMER).toBe(OrderStatus.ArrivedPickup);
    expect(LegacyToSpecStatus.PICKED_UP).toBe(OrderStatus.PickedUp);
    expect(LegacyToSpecStatus.DROPPED_AT_SHOP).toBe(OrderStatus.AtLaundry);
    expect(LegacyToSpecStatus.WASHING).toBe(OrderStatus.Washing);
    expect(LegacyToSpecStatus.DRYING).toBe(OrderStatus.Drying);
    expect(LegacyToSpecStatus.IRONING).toBe(OrderStatus.Ironing);
    expect(LegacyToSpecStatus.READY_FOR_DELIVERY).toBe(OrderStatus.ReadyForDelivery);
    expect(LegacyToSpecStatus.RIDER_EN_ROUTE_TO_CUSTOMER_DROPOFF).toBe(OrderStatus.DeliveryEnRoute);
    expect(LegacyToSpecStatus.DELIVERED).toBe(OrderStatus.Delivered);
    expect(LegacyToSpecStatus.CANCELLED).toBe(OrderStatus.Cancelled);
  });

  it("folds the two collapsed states onto the earlier state, never forward", () => {
    // An order mid-leg has not finished the leg. Mapping it forward would skip
    // the proof capture that now rides on PickedUp and Delivered.
    expect(LegacyToSpecStatus.IN_TRANSIT_TO_SHOP).toBe(OrderStatus.PickedUp);
    expect(LegacyToSpecStatus.RIDER_ARRIVED_AT_DROPOFF).toBe(OrderStatus.DeliveryEnRoute);

    expect(LegacyToSpecStatus.IN_TRANSIT_TO_SHOP).not.toBe(OrderStatus.AtLaundry);
    expect(LegacyToSpecStatus.RIDER_ARRIVED_AT_DROPOFF).not.toBe(OrderStatus.Delivered);
  });
});

describe("isLegacyOrderStatus", () => {
  it("recognises legacy values", () => {
    expect(isLegacyOrderStatus("DROPPED_AT_SHOP")).toBe(true);
    expect(isLegacyOrderStatus("RIDER_ARRIVED_AT_DROPOFF")).toBe(true);
  });

  it("rejects spec values and junk", () => {
    expect(isLegacyOrderStatus("AtLaundry")).toBe(false);
    expect(isLegacyOrderStatus("Completed")).toBe(false);
    expect(isLegacyOrderStatus("NOT_A_STATUS")).toBe(false);
    expect(isLegacyOrderStatus("")).toBe(false);
  });
});

describe("toSpecStatus", () => {
  it("converts legacy values", () => {
    expect(toSpecStatus("IN_TRANSIT_TO_SHOP")).toBe(OrderStatus.PickedUp);
  });

  it("passes already-migrated values through — this is what makes the migration idempotent", () => {
    for (const status of Object.values(OrderStatus)) {
      expect(toSpecStatus(status), status).toBe(status);
    }
  });

  it("returns null for anything it cannot place, rather than guessing", () => {
    expect(toSpecStatus("WAT")).toBeNull();
    expect(toSpecStatus("")).toBeNull();
    expect(toSpecStatus("delivered")).toBeNull();
  });

  it("does not resolve Object.prototype keys", () => {
    // Guards the hasOwnProperty lookups against constructor/toString etc.
    expect(toSpecStatus("constructor")).toBeNull();
    expect(toSpecStatus("toString")).toBeNull();
    expect(toSpecStatus("__proto__")).toBeNull();
  });
});
