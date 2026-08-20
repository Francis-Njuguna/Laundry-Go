/**
 * Order creation, end to end against a real mongod: POST /api/orders and assert the
 * money actually written to the document.
 *
 * The unit suite already covers the pricing arithmetic in isolation. What it cannot
 * catch is a wiring bug — the server reading a rate it never stores, freezing the
 * wrong number onto the order, or trusting a client-supplied distance. That is what
 * this file is for, so the assertions here are about the *stored* document.
 */
import { beforeAll, afterAll, beforeEach, describe, it, expect } from "vitest";
import express from "express";
import type { Server } from "http";
import mongoose from "mongoose";
import {
  COMMISSION_TIERS,
  OrderStatus,
  billableDistanceKm,
  computeOrderPricing,
  deliveryFeeFor,
} from "@laundrygo/shared";
import {
  connectMemoryMongo,
  disconnectMemoryMongo,
  clearCollections,
} from "../helpers/mongo";

// env.ts throws on missing vars and is pulled in transitively by the router, so it
// must be satisfied before that import graph is touched.
process.env.MONGODB_URI ??= "mongodb://127.0.0.1:27017/laundrygo-test";
process.env.JWT_SECRET ??= "test-secret-not-used-in-production";

// Imported after the env guard above. Static imports would hoist above it and throw.
const { default: orderRouter } = await import("../../backend/src/routes/order.routes");
const { Order } = await import("../../backend/src/models/Order");
const { Shop } = await import("../../backend/src/models/Shop");
const { User } = await import("../../backend/src/models/User");
const { signToken } = await import("../../backend/src/utils/jwt");

// Nairobi CBD and Westlands — a realistic, non-zero delivery leg.
const CBD: [number, number] = [36.8219, -1.2921];
const WESTLANDS: [number, number] = [36.8065, -1.2673];

let app: express.Express;
let server: Server;
let baseUrl: string;

beforeAll(async () => {
  await connectMemoryMongo();
  app = express();
  app.use(express.json());
  app.use("/api/orders", orderRouter);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Failed to bind test server");
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve()))
  );
  await disconnectMemoryMongo();
});

beforeEach(async () => {
  await clearCollections();
});

/** A customer plus a shop offering "wash" at 200 KES/unit. */
async function seed(opts: { completedOrders?: number } = {}) {
  // phone and email are both uniquely indexed, so every seeded user needs distinct
  // values or the second test in a run fails on a duplicate key.
  const unique = new mongoose.Types.ObjectId().toString().slice(-8);

  const customer = await User.create({
    name: "Test Customer",
    email: `customer-${unique}@example.com`,
    phone: `+2547${unique.slice(0, 8)}`,
    passwordHash: "not-verified-in-this-suite",
    role: "customer",
  });

  const owner = await User.create({
    name: "Test Owner",
    email: `owner-${unique}@example.com`,
    phone: `+2546${unique.slice(0, 8)}`,
    passwordHash: "not-verified-in-this-suite",
    role: "owner",
  });

  const shop = await Shop.create({
    ownerId: owner._id,
    name: "Test Laundry",
    address: "Kimathi Street, Nairobi",
    location: { type: "Point", coordinates: CBD },
    services: [{ name: "wash", price: 200, estTurnaroundMins: 120 }],
    isActive: true,
  });

  // Completed orders drive the commission tier, so they must be real documents.
  const count = opts.completedOrders ?? 0;
  if (count > 0) {
    await Order.insertMany(
      Array.from({ length: count }, () => ({
        customerId: customer._id,
        shopId: shop._id,
        items: [{ type: "wash", qty: 1 }],
        pickup: { address: "a", location: { type: "Point", coordinates: CBD } },
        dropoff: { address: "b", location: { type: "Point", coordinates: CBD } },
        status: OrderStatus.Completed,
        price: 200,
        paymentMethod: "cash",
        paymentStatus: "paid",
      }))
    );
  }

  const token = signToken({
    userId: String(customer._id),
    role: "customer",
  });

  return { customer, shop, token };
}

function createOrder(
  token: string,
  body: Record<string, unknown>
): Promise<{ status: number; json: any }> {
  return fetch(`${baseUrl}/api/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, json: await r.json() }));
}

function orderBody(overrides: Record<string, unknown> = {}) {
  return {
    shopId: undefined as unknown as string, // caller fills this
    items: [{ type: "wash", qty: 2 }],
    pickup: { address: "Kimathi Street", location: { coordinates: CBD } },
    dropoff: { address: "Westlands", location: { coordinates: WESTLANDS } },
    paymentMethod: "cash",
    ...overrides,
  };
}

describe("POST /api/orders — stored money", () => {
  it("freezes the full pricing breakdown onto the order", async () => {
    const { shop, token } = await seed();
    const res = await createOrder(token, orderBody({ shopId: String(shop._id) }));

    expect(res.status).toBe(201);

    const stored = await Order.findById(res.json.data._id).lean();
    expect(stored).toBeTruthy();
    expect(stored!.pricing).toBeTruthy();

    // 2 × 200 KES of laundry, first-tier commission, real distance CBD→Westlands.
    const distanceKm = billableDistanceKm(CBD, WESTLANDS);
    const expected = computeOrderPricing({
      laundryPrice: 400,
      distanceKm,
      shopCompletedOrderCount: 0,
    });

    expect(stored!.pricing!.laundry).toBe(expected.laundry);
    expect(stored!.pricing!.deliveryFee).toBe(expected.deliveryFee);
    expect(stored!.pricing!.commissionRate).toBe(expected.commissionRate);
    expect(stored!.pricing!.commissionAmount).toBe(expected.commissionAmount);
    expect(stored!.pricing!.shopPayout).toBe(expected.shopPayout);
    expect(stored!.pricing!.riderPayout).toBe(expected.riderPayout);
    expect(stored!.pricing!.platformNet).toBe(expected.platformNet);
  });

  it("stores price as the grand total, which is what cash-confirm checks", async () => {
    const { shop, token } = await seed();
    const res = await createOrder(token, orderBody({ shopId: String(shop._id) }));

    const stored = await Order.findById(res.json.data._id).lean();
    const p = stored!.pricing!;

    // The settlement handler compares the rider's collected amount to `price`, so
    // `price` must be laundry + delivery, not the laundry subtotal alone. Charging
    // only the subtotal would silently give away the delivery fee on every order.
    expect(stored!.price).toBe(p.laundry + p.deliveryFee);
    expect(stored!.price).toBeGreaterThan(p.laundry);
  });

  it("allocates every shilling collected: shop + rider + platform === price", async () => {
    const { shop, token } = await seed();
    const res = await createOrder(token, orderBody({ shopId: String(shop._id) }));

    const stored = await Order.findById(res.json.data._id).lean();
    const p = stored!.pricing!;

    expect(p.shopPayout + p.riderPayout + p.platformNet).toBe(stored!.price);
  });

  it("derives distance server-side, ignoring any client-supplied distance", async () => {
    const { shop, token } = await seed();

    // A forged distance of 0 would zero out the per-km part of the delivery fee.
    const res = await createOrder(
      token,
      orderBody({ shopId: String(shop._id), distanceKm: 0, deliveryFee: 0, price: 1 })
    );

    const stored = await Order.findById(res.json.data._id).lean();
    const realDistance = billableDistanceKm(CBD, WESTLANDS);

    expect(stored!.pricing!.distanceKm).toBeCloseTo(realDistance, 6);
    expect(stored!.pricing!.distanceKm).toBeGreaterThan(0);
    expect(stored!.pricing!.deliveryFee).toBe(deliveryFeeFor(realDistance));
    expect(stored!.price).not.toBe(1);
  });

  it("charges a higher-volume shop's customer the same, but pays the shop less", async () => {
    const lowVolume = await seed();
    const lowRes = await createOrder(
      lowVolume.token,
      orderBody({ shopId: String(lowVolume.shop._id) })
    );
    const low = await Order.findById(lowRes.json.data._id).lean();

    await clearCollections();

    // COMMISSION_TIERS is ordered highest-threshold-first and has no max field, so
    // the next tier up from the base is the second-to-last entry. Deriving it this
    // way keeps the test honest if the table is re-tiered later.
    const nextTierUp = COMMISSION_TIERS[COMMISSION_TIERS.length - 2];
    const highVolume = await seed({ completedOrders: nextTierUp.minCompletedOrders });
    const highRes = await createOrder(
      highVolume.token,
      orderBody({ shopId: String(highVolume.shop._id) })
    );
    const high = await Order.findById(highRes.json.data._id).lean();

    // The customer is insulated from the shop's tier.
    expect(high!.price).toBe(low!.price);
    // Guard against a silent tier miss: assert the rates are the ones intended, not
    // merely that one is smaller. An earlier version of this test seeded NaN orders
    // and both shops landed in the base tier, which `toBeLessThan` alone caught only
    // by accident.
    expect(low!.pricing!.commissionRate).toBe(
      COMMISSION_TIERS[COMMISSION_TIERS.length - 1].rate
    );
    expect(high!.pricing!.commissionRate).toBe(nextTierUp.rate);
    // But the platform takes a smaller cut, so the shop keeps more.
    expect(high!.pricing!.commissionRate).toBeLessThan(low!.pricing!.commissionRate);
    expect(high!.pricing!.shopPayout).toBeGreaterThan(low!.pricing!.shopPayout);
  });

  it("rejects an order for a shop that does not exist", async () => {
    const { token } = await seed();
    const res = await createOrder(
      token,
      orderBody({ shopId: String(new mongoose.Types.ObjectId()) })
    );
    expect(res.status).toBe(404);
  });
});
