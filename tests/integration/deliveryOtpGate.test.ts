/**
 * The delivery OTP gate at the route level, against a real mongod.
 *
 * The unit suite proves the OTP primitives. This proves the thing that actually
 * protects money: that PATCH /api/riders/jobs/:id/status refuses Delivered without a
 * valid code when the gate is on, that a wrong attempt is *persisted* (so the lockout
 * is real rather than per-request), and that the hash never leaves the server.
 *
 * DELIVERY_OTP_REQUIRED is read from env at request time via the env module, so each
 * test sets it directly on the imported object rather than re-importing the router.
 */
import { beforeAll, afterAll, beforeEach, describe, it, expect } from "vitest";
import express from "express";
import type { Server } from "http";
import mongoose from "mongoose";
import { OrderStatus, DELIVERY_OTP_MAX_ATTEMPTS } from "@laundrygo/shared";
import {
  connectMemoryMongo,
  disconnectMemoryMongo,
  clearCollections,
} from "../helpers/mongo";

process.env.MONGODB_URI ??= "mongodb://127.0.0.1:27017/laundrygo-test";
process.env.JWT_SECRET ??= "test-secret-not-used-in-production";

const { default: riderRouter } = await import("../../backend/src/routes/rider.routes");
const { default: orderRouter } = await import("../../backend/src/routes/order.routes");
const { Order } = await import("../../backend/src/models/Order");
const { Shop } = await import("../../backend/src/models/Shop");
const { User } = await import("../../backend/src/models/User");
const { Rider } = await import("../../backend/src/models/Rider");
const { signToken } = await import("../../backend/src/utils/jwt");
const { env } = await import("../../backend/src/config/env");
const { hashDeliveryOtp } = await import("../../backend/src/services/deliveryOtp");
const { errorHandler } = await import("../../backend/src/middleware/errorHandler");

const CBD: [number, number] = [36.8219, -1.2921];

let app: express.Express;
let server: Server;
let baseUrl: string;

beforeAll(async () => {
  await connectMemoryMongo();
  app = express();
  app.use(express.json());
  app.use("/api/riders", riderRouter);
  // The owner override lives on the order router; the gate it lifts lives on the
  // rider router, so proving the hatch works end to end needs both mounted.
  app.use("/api/orders", orderRouter);
  // Production mounts this after the routers (backend/src/index.ts), and it is what
  // turns a ZodError into a 400. Without it a validation failure surfaces as Express's
  // default 500 and the test would be asserting against the wrong wiring.
  app.use(errorHandler);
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

/** An order already on the delivery leg, with a rider assigned to it. */
async function seedOnDeliveryLeg() {
  const unique = new mongoose.Types.ObjectId().toString().slice(-8);

  const customer = await User.create({
    name: "Customer", email: `c-${unique}@e.com`, phone: `+2547${unique.slice(0, 8)}`,
    passwordHash: "x", role: "customer",
  });
  const owner = await User.create({
    name: "Owner", email: `o-${unique}@e.com`, phone: `+2546${unique.slice(0, 8)}`,
    passwordHash: "x", role: "owner",
  });
  const riderUser = await User.create({
    name: "Rider", email: `r-${unique}@e.com`, phone: `+2545${unique.slice(0, 8)}`,
    passwordHash: "x", role: "rider",
  });
  const rider = await Rider.create({
    userId: riderUser._id,
    vehicleType: "motorbike",
    isOnline: true,
  });
  const shop = await Shop.create({
    ownerId: owner._id, name: "Shop", address: "Nairobi",
    location: { type: "Point", coordinates: CBD },
    services: [{ name: "wash", price: 200, estTurnaroundMins: 120 }],
    isActive: true,
  });

  const order = await Order.create({
    customerId: customer._id,
    shopId: shop._id,
    riderId: rider._id,
    items: [{ type: "wash", qty: 1 }],
    pickup: { address: "a", location: { type: "Point", coordinates: CBD } },
    dropoff: { address: "b", location: { type: "Point", coordinates: CBD } },
    status: OrderStatus.ReadyForDelivery,
    price: 250,
    paymentMethod: "cash",
    paymentStatus: "pending",
  });

  const token = signToken({ userId: String(riderUser._id), role: "rider" });
  const ownerToken = signToken({ userId: String(owner._id), role: "owner" });
  return { order, token, ownerToken, rider, owner, shop };
}

function patchStatus(
  orderId: string,
  token: string,
  body: Record<string, unknown>
) {
  return fetch(`${baseUrl}/api/riders/jobs/${orderId}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}

/**
 * Reads the OTP state. select:false keeps it out of ordinary queries, and the schema's
 * toJSON/toObject transform strips it from serialised output — so this uses .lean(),
 * which bypasses document transforms and returns the raw stored shape.
 */
async function readOtp(orderId: mongoose.Types.ObjectId | string) {
  const doc = await Order.findById(orderId).select("+deliveryOtp").lean();
  return (doc as any)?.deliveryOtp as
    | { hash: string; issuedAt: Date; expiresAt: Date; attempts: number; verifiedAt?: Date }
    | undefined;
}

describe("issuing the code", () => {
  it("generates a hashed code when the order enters DeliveryEnRoute", async () => {
    const { order, token } = await seedOnDeliveryLeg();

    const res = await patchStatus(String(order._id), token, {
      status: OrderStatus.DeliveryEnRoute,
    });
    expect(res.status).toBe(200);

    const otp = await readOtp(order._id);
    expect(otp?.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(otp?.attempts).toBe(0);
    expect(otp?.verifiedAt).toBeUndefined();
    expect(otp!.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("never returns the code or its hash to the rider", async () => {
    const { order, token } = await seedOnDeliveryLeg();

    const res = await patchStatus(String(order._id), token, {
      status: OrderStatus.DeliveryEnRoute,
    });
    const body = await res.json();

    // The whole gate rests on this: if the rider app can read either value, it can
    // satisfy the check without ever speaking to the customer.
    const otp = await readOtp(order._id);
    const serialised = JSON.stringify(body);
    expect(serialised).not.toContain(otp!.hash);
    expect(serialised).not.toContain("deliveryOtp");
  });

  it("re-issues a fresh code on re-entry, invalidating the previous one", async () => {
    const { order, token } = await seedOnDeliveryLeg();

    await patchStatus(String(order._id), token, { status: OrderStatus.DeliveryEnRoute });
    const first = await readOtp(order._id);

    // Drive it back onto the leg the way a reassignment would.
    await Order.findByIdAndUpdate(order._id, { status: OrderStatus.ReadyForDelivery });
    await patchStatus(String(order._id), token, { status: OrderStatus.DeliveryEnRoute });
    const second = await readOtp(order._id);

    expect(second!.hash).not.toBe(first!.hash);
  });
  it("never writes the code to the logs", async () => {
    // notifyDeliveryOtp promises not to log the code, but it delegates to sendSms,
    // whose unconfigured-provider path logs the whole message body — which printed
    // every OTP in plaintext to the backend console until sensitive:true was added.
    const { order, token } = await seedOnDeliveryLeg();

    const lines: string[] = [];
    const origLog = console.log;
    const origWarn = console.warn;
    console.log = (...a: unknown[]) => { lines.push(a.join(" ")); };
    console.warn = (...a: unknown[]) => { lines.push(a.join(" ")); };
    try {
      await patchStatus(String(order._id), token, {
        status: OrderStatus.DeliveryEnRoute,
      });
      // Give the fire-and-forget notification a tick to run.
      await new Promise((r) => setTimeout(r, 50));
    } finally {
      console.log = origLog;
      console.warn = origWarn;
    }

    const output = lines.join("\n");
    const notified = output
      .split("\n")
      .filter((l) => l.includes("delivery code") || l.includes("[sms:") || l.includes("[push:"));

    // Hash every 6-digit run in the notification output and compare against the stored
    // hash. A blanket /\b\d{6}\b/ ban is wrong here: the log line carries the order's
    // short id, a 6-char hex slice that is all-digits often enough to fail at random —
    // it flagged the order number, not a leak. This asserts the actual property: no
    // logged number is *the code*.
    const stored = await readOtp(order._id);
    for (const line of notified) {
      for (const candidate of line.match(/\d{6}/g) ?? []) {
        expect(hashDeliveryOtp(candidate)).not.toBe(stored!.hash);
      }
    }
    // And it must have actually tried to notify, or this test proves nothing.
    expect(notified.length).toBeGreaterThan(0);
  });
});

describe("enforcement when DELIVERY_OTP_REQUIRED is on", () => {
  const original = env.DELIVERY_OTP_REQUIRED;
  beforeEach(() => { (env as any).DELIVERY_OTP_REQUIRED = true; });
  afterAll(() => { (env as any).DELIVERY_OTP_REQUIRED = original; });

  it("refuses Delivered with no code at all", async () => {
    const { order, token } = await seedOnDeliveryLeg();
    await patchStatus(String(order._id), token, { status: OrderStatus.DeliveryEnRoute });

    const res = await patchStatus(String(order._id), token, {
      status: OrderStatus.Delivered,
    });

    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.data.otpFailure).toBe("missing");

    // The order must not have moved, and cash must not be marked collected.
    const after = await Order.findById(order._id);
    expect(after!.status).toBe(OrderStatus.DeliveryEnRoute);
    expect(after!.paymentStatus).toBe("pending");
  });

  it("refuses a wrong code and persists the attempt", async () => {
    const { order, token } = await seedOnDeliveryLeg();
    await patchStatus(String(order._id), token, { status: OrderStatus.DeliveryEnRoute });

    const res = await patchStatus(String(order._id), token, {
      status: OrderStatus.Delivered,
      proofOtp: "000000",
    });

    expect(res.status).toBe(403);
    // Persistence is the point: a counter that resets each request bounds nothing.
    const otp = await readOtp(order._id);
    expect(otp!.attempts).toBe(1);
  });

  it("locks the order after the configured number of wrong attempts", async () => {
    const { order, token } = await seedOnDeliveryLeg();
    await patchStatus(String(order._id), token, { status: OrderStatus.DeliveryEnRoute });

    for (let i = 0; i < DELIVERY_OTP_MAX_ATTEMPTS; i++) {
      await patchStatus(String(order._id), token, {
        status: OrderStatus.Delivered,
        proofOtp: "000000",
      });
    }

    const res = await patchStatus(String(order._id), token, {
      status: OrderStatus.Delivered,
      proofOtp: "000000",
    });
    const body = await res.json();
    expect(body.data.otpFailure).toBe("locked");
  });

  it("accepts the correct code, delivers, and settles the cash", async () => {
    const { order, token } = await seedOnDeliveryLeg();
    await patchStatus(String(order._id), token, { status: OrderStatus.DeliveryEnRoute });

    // The plaintext is never stored, so the test cannot read it. Overwrite the hash
    // with one for a code we know — the same thing the real SMS gives the customer.
    const known = "424242";
    await Order.findByIdAndUpdate(order._id, {
      "deliveryOtp.hash": hashDeliveryOtp(known),
    });

    const res = await patchStatus(String(order._id), token, {
      status: OrderStatus.Delivered,
      proofOtp: known,
    });

    expect(res.status).toBe(200);
    const after = await Order.findById(order._id);
    // Cash settles on delivery, which auto-completes the order.
    expect(after!.paymentStatus).toBe("paid");
    expect(after!.status).toBe(OrderStatus.Completed);

    const otp = await readOtp(order._id);
    expect(otp!.verifiedAt).toBeInstanceOf(Date);
  });

  it("tolerates whitespace around the code from an SMS copy-paste", async () => {
    const { order, token } = await seedOnDeliveryLeg();
    await patchStatus(String(order._id), token, { status: OrderStatus.DeliveryEnRoute });

    const known = "135790";
    await Order.findByIdAndUpdate(order._id, {
      "deliveryOtp.hash": hashDeliveryOtp(known),
    });

    const res = await patchStatus(String(order._id), token, {
      status: OrderStatus.Delivered,
      proofOtp: ` ${known} `,
    });
    expect(res.status).toBe(200);
  });
});

describe("when DELIVERY_OTP_REQUIRED is off (the default)", () => {
  const original = env.DELIVERY_OTP_REQUIRED;
  beforeEach(() => { (env as any).DELIVERY_OTP_REQUIRED = false; });
  afterAll(() => { (env as any).DELIVERY_OTP_REQUIRED = original; });

  it("still allows delivery without a code, so deliveries are not stuck", async () => {
    // This is the deliberate escape hatch: SMS is not wired up yet, so enforcing the
    // gate today would make every order unmarkable. See DECISIONS.md section 8.
    const { order, token } = await seedOnDeliveryLeg();
    await patchStatus(String(order._id), token, { status: OrderStatus.DeliveryEnRoute });

    const res = await patchStatus(String(order._id), token, {
      status: OrderStatus.Delivered,
    });

    expect(res.status).toBe(200);
    const after = await Order.findById(order._id);
    expect(after!.status).toBe(OrderStatus.Completed);
  });

  it("still records the failed attempt, so the audit trail is intact", async () => {
    const { order, token } = await seedOnDeliveryLeg();
    await patchStatus(String(order._id), token, { status: OrderStatus.DeliveryEnRoute });

    await patchStatus(String(order._id), token, {
      status: OrderStatus.Delivered,
      proofOtp: "000000",
    });

    const otp = await readOtp(order._id);
    expect(otp!.attempts).toBe(1);
  });
});

/**
 * The owner override — DECISIONS.md section 14. This is the escape hatch for a customer
 * who cannot produce a code, and the reason the gate can be switched on at all without
 * stranding riders holding goods.
 */
describe("owner override", () => {
  const REASON = "Customer phone unreachable; handed to spouse at the gate";

  function override(orderId: string, token: string, body: Record<string, unknown>) {
    return fetch(`${baseUrl}/api/orders/${orderId}/otp-override`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
  }

  beforeEach(() => {
    env.DELIVERY_OTP_REQUIRED = true;
  });

  it("lets the rider deliver with no code once the owner authorises it", async () => {
    const { order, token, ownerToken } = await seedOnDeliveryLeg();
    await patchStatus(String(order._id), token, { status: OrderStatus.DeliveryEnRoute });

    // Without the override this is a 403 — proven by the enforcement suite above.
    const blocked = await patchStatus(String(order._id), token, {
      status: OrderStatus.Delivered,
    });
    expect(blocked.status).toBe(403);

    const res = await override(String(order._id), ownerToken, { reason: REASON });
    expect(res.status).toBe(200);

    const delivered = await patchStatus(String(order._id), token, {
      status: OrderStatus.Delivered,
    });
    expect(delivered.status).toBe(200);
  });

  it("records who authorised it and why", async () => {
    const { order, token, ownerToken, owner } = await seedOnDeliveryLeg();
    await patchStatus(String(order._id), token, { status: OrderStatus.DeliveryEnRoute });

    await override(String(order._id), ownerToken, { reason: REASON });

    const otp = (await readOtp(order._id)) as any;
    expect(String(otp.overriddenBy)).toBe(String(owner._id));
    expect(otp.overrideReason).toBe(REASON);
  });

  it("refuses a reason too short to be an audit trail", async () => {
    const { order, token, ownerToken } = await seedOnDeliveryLeg();
    await patchStatus(String(order._id), token, { status: OrderStatus.DeliveryEnRoute });

    const res = await override(String(order._id), ownerToken, { reason: "ok" });
    expect(res.status).toBe(400);

    // And the gate must still be shut.
    const blocked = await patchStatus(String(order._id), token, {
      status: OrderStatus.Delivered,
    });
    expect(blocked.status).toBe(403);
  });

  it("refuses a rider trying to lift the gate on themselves", async () => {
    // The whole point of the gate is that the rider cannot self-certify delivery. If a
    // rider token could override, the feature would be theatre.
    const { order, token } = await seedOnDeliveryLeg();
    await patchStatus(String(order._id), token, { status: OrderStatus.DeliveryEnRoute });

    const res = await override(String(order._id), token, { reason: REASON });
    expect(res.status).toBe(403);
  });

  it("refuses an owner from a different shop", async () => {
    const mine = await seedOnDeliveryLeg();
    const theirs = await seedOnDeliveryLeg();
    await patchStatus(String(mine.order._id), mine.token, {
      status: OrderStatus.DeliveryEnRoute,
    });

    // A valid owner token, but not for this order's shop.
    const res = await override(String(mine.order._id), theirs.ownerToken, { reason: REASON });
    expect(res.status).toBe(403);
  });

  it("refuses before a code has been issued", async () => {
    // Nothing to override on an order that has not reached the delivery leg; allowing
    // it would let an owner pre-authorise every future handover.
    const { order, ownerToken } = await seedOnDeliveryLeg();

    const res = await override(String(order._id), ownerToken, { reason: REASON });
    expect(res.status).toBe(409);
  });
});
