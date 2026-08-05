import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { ObjectId } from "mongodb";
import { OrderStatus } from "@laundrygo/shared";
import {
  migrateOrderStatuses,
  assertNoLegacyStatusesRemain,
} from "../../backend/scripts/migrate-order-status";
import {
  connectMemoryMongo,
  disconnectMemoryMongo,
  clearCollections,
  rawDb,
} from "../helpers/mongo";

interface RawOrder {
  _id: ObjectId;
  status: string;
  statusHistory?: Array<{ status: string; timestamp?: Date }>;
}

async function insertOrders(orders: RawOrder[]): Promise<void> {
  await rawDb().collection("orders").insertMany(orders);
}

async function findOrders(): Promise<RawOrder[]> {
  return rawDb()
    .collection("orders")
    .find({})
    .sort({ _id: 1 })
    .toArray() as Promise<RawOrder[]>;
}

/** A doc that exercises the full range of rename and collapse cases. */
function makeSampleOrder(overrides: Partial<RawOrder> = {}): RawOrder {
  return {
    _id: new ObjectId(),
    status: "PICKED_UP",
    statusHistory: [
      { status: "REQUESTED" },
      { status: "ACCEPTED" },
      { status: "RIDER_ASSIGNED" },
      { status: "RIDER_EN_ROUTE_TO_CUSTOMER" },
      { status: "RIDER_ARRIVED_AT_CUSTOMER" },
      { status: "PICKED_UP" },
      { status: "IN_TRANSIT_TO_SHOP" },
    ],
    ...overrides,
  };
}

describe("migrateOrderStatuses", () => {
  beforeAll(async () => {
    await connectMemoryMongo();
  });

  afterAll(async () => {
    await disconnectMemoryMongo();
  });

  beforeEach(async () => {
    await clearCollections();
  });

  it("renames both status and statusHistory onto spec values", async () => {
    await insertOrders([makeSampleOrder()]);

    const result = await migrateOrderStatuses(rawDb());

    expect(result.scanned).toBe(1);
    expect(result.ordersUpdated).toBe(1);
    expect(result.statusFieldsChanged).toBe(1);
    expect(result.historyEntriesChanged).toBe(7);

    const [order] = await findOrders();
    expect(order.status).toBe(OrderStatus.PickedUp);
    expect(order.statusHistory?.map((h) => h.status)).toEqual([
      OrderStatus.Requested,
      OrderStatus.Accepted,
      OrderStatus.RiderAssigned,
      OrderStatus.PickupEnRoute,
      OrderStatus.ArrivedPickup,
      OrderStatus.PickedUp,
      OrderStatus.PickedUp,
    ]);
  });

  it("collapses IN_TRANSIT_TO_SHOP onto PickedUp, not AtLaundry", async () => {
    await insertOrders([makeSampleOrder({ status: "IN_TRANSIT_TO_SHOP" })]);

    await migrateOrderStatuses(rawDb());

    const [order] = await findOrders();
    expect(order.status).toBe(OrderStatus.PickedUp);
  });

  it("collapses RIDER_ARRIVED_AT_DROPOFF onto DeliveryEnRoute, not Delivered", async () => {
    await insertOrders([makeSampleOrder({ status: "RIDER_ARRIVED_AT_DROPOFF" })]);

    await migrateOrderStatuses(rawDb());

    const [order] = await findOrders();
    expect(order.status).toBe(OrderStatus.DeliveryEnRoute);
  });

  it("leaves a fully migrated order untouched (idempotent)", async () => {
    const alreadyMigrated: RawOrder = {
      _id: new ObjectId(),
      status: OrderStatus.Delivered,
      statusHistory: [{ status: OrderStatus.Accepted }, { status: OrderStatus.Delivered }],
    };
    await insertOrders([alreadyMigrated]);

    const first = await migrateOrderStatuses(rawDb());
    const second = await migrateOrderStatuses(rawDb());

    expect(first.scanned).toBe(0);
    expect(first.ordersUpdated).toBe(0);
    expect(second.scanned).toBe(0);
    expect(second.ordersUpdated).toBe(0);
  });

  it("is a no-op on a collection with no orders at all", async () => {
    const result = await migrateOrderStatuses(rawDb());
    expect(result).toMatchObject({ scanned: 0, ordersUpdated: 0, unmappable: [] });
  });

  it("does not rewrite a document that is already fully spec-migrated inside history", async () => {
    await insertOrders([
      makeSampleOrder({
        status: OrderStatus.AtLaundry,
        statusHistory: [{ status: OrderStatus.Requested }],
      }),
    ]);

    const result = await migrateOrderStatuses(rawDb());

    // scanned: the filter only matches legacy values, so this doc is skipped.
    expect(result.scanned).toBe(0);
  });

  it("in dry-run mode reports the work but writes nothing", async () => {
    await insertOrders([makeSampleOrder()]);

    const result = await migrateOrderStatuses(rawDb(), { dryRun: true });

    expect(result.ordersUpdated).toBe(1);
    expect(result.statusFieldsChanged).toBe(1);

    const [order] = await findOrders();
    expect(order.status).toBe("PICKED_UP");
  });

  it("refuses to migrate when it meets a value it cannot map", async () => {
    await insertOrders([makeSampleOrder({ status: "NOT_A_LEGACY_STATUS" })]);

    await expect(migrateOrderStatuses(rawDb())).rejects.toThrow(/no mapping/i);

    // And it must not have half-applied anything before refusing.
    const [order] = await findOrders();
    expect(order.status).toBe("NOT_A_LEGACY_STATUS");
    expect(order.statusHistory?.map((h) => h.status)).toContain("REQUESTED");
  });

  it("collects every unmappable value, not just the first", async () => {
    await insertOrders([
      makeSampleOrder({
        statusHistory: [
          { status: "REQUESTED" },
          { status: "WHAT_IS_THIS" },
          { status: "ALSO_BAD" },
        ],
      }),
    ]);

    try {
      await migrateOrderStatuses(rawDb());
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(String(err)).toContain("WHAT_IS_THIS");
      expect(String(err)).toContain("ALSO_BAD");
    }
  });

  it("handles many documents in one bulk write", async () => {
    const orders = Array.from({ length: 50 }, (_, i) =>
      makeSampleOrder({ _id: new ObjectId(), status: i % 2 ? "DROPPED_AT_SHOP" : "READY_FOR_DELIVERY" })
    );
    await insertOrders(orders);

    const result = await migrateOrderStatuses(rawDb());

    expect(result.ordersUpdated).toBe(50);
  });
});

describe("assertNoLegacyStatusesRemain", () => {
  beforeAll(async () => {
    await connectMemoryMongo();
  });

  afterAll(async () => {
    await disconnectMemoryMongo();
  });

  beforeEach(async () => {
    await clearCollections();
  });

  it("passes when the collection holds no legacy values", async () => {
    await insertOrders([
      { _id: new ObjectId(), status: OrderStatus.Completed, statusHistory: [] },
    ]);

    await expect(assertNoLegacyStatusesRemain(rawDb())).resolves.toBeUndefined();
  });

  it("throws while any legacy value survives", async () => {
    await insertOrders([
      { _id: new ObjectId(), status: OrderStatus.Washing, statusHistory: [] },
      { _id: new ObjectId(), status: "DELIVERED", statusHistory: [] },
    ]);

    await expect(assertNoLegacyStatusesRemain(rawDb())).rejects.toThrow(/incomplete/i);
  });
});
