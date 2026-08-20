/**
 * Pricing, commission and rider pay.
 *
 * This is money code, so the tests assert invariants (the platform never loses
 * money on delivery, payouts always reconcile to the total) alongside the specific
 * rates from DECISIONS.md sections 3, 4 and 6.
 */
import { describe, it, expect } from "vitest";
import {
  COMMISSION_TIERS,
  DELIVERY_FEE,
  RIDER_PAY,
  ROAD_CIRCUITY_FACTOR,
  commissionRateFor,
  deliveryFeeFor,
  riderPayFor,
  roundKes,
  haversineKm,
  billableDistanceKm,
  computeOrderPricing,
} from "@laundrygo/shared";

describe("commissionRateFor", () => {
  it("applies the decided tiers at their boundaries", () => {
    expect(commissionRateFor(0)).toBe(0.20);
    expect(commissionRateFor(99)).toBe(0.20);
    expect(commissionRateFor(100)).toBe(0.15);   // tier boundary is inclusive
    expect(commissionRateFor(499)).toBe(0.15);
    expect(commissionRateFor(500)).toBe(0.10);   // tier boundary is inclusive
    expect(commissionRateFor(10_000)).toBe(0.10);
  });

  it("never returns undefined or NaN, whatever the count", () => {
    // A missing fallback here would produce `undefined * price = NaN` and silently
    // write NaN commission onto an order.
    for (const count of [-100, -1, 0, 1, 99, 100, 500, 1e6]) {
      const rate = commissionRateFor(count);
      expect(Number.isFinite(rate)).toBe(true);
      expect(rate).toBeGreaterThan(0);
    }
  });

  it("treats a negative count as a new shop rather than falling through the table", () => {
    expect(commissionRateFor(-5)).toBe(0.20);
  });

  it("floors fractional counts", () => {
    expect(commissionRateFor(99.9)).toBe(0.20);
    expect(commissionRateFor(100.1)).toBe(0.15);
  });

  it("never rewards a shop for doing fewer orders", () => {
    // The rate must be monotonically non-increasing as volume grows.
    let previous = commissionRateFor(0);
    for (let count = 1; count <= 1000; count += 7) {
      const rate = commissionRateFor(count);
      expect(rate).toBeLessThanOrEqual(previous);
      previous = rate;
    }
  });

  it("keeps the tier table ordered highest-threshold-first", () => {
    // commissionRateFor relies on first-match-wins, so a reordered table would
    // silently give every shop the 20% rate.
    const thresholds = COMMISSION_TIERS.map((t) => t.minCompletedOrders);
    expect(thresholds).toEqual([...thresholds].sort((a, b) => b - a));
    expect(thresholds.at(-1)).toBe(0); // must terminate at zero to always match
  });
});

describe("deliveryFeeFor / riderPayFor", () => {
  it("charges the decided base plus per-km rate", () => {
    expect(deliveryFeeFor(0)).toBe(DELIVERY_FEE.baseKes);
    expect(deliveryFeeFor(1)).toBe(70);   // 50 + 20
    expect(deliveryFeeFor(5)).toBe(150);  // 50 + 100
    expect(deliveryFeeFor(10)).toBe(250);
  });

  it("pays the rider the decided base plus per-km rate", () => {
    expect(riderPayFor(0)).toBe(RIDER_PAY.baseKes);
    expect(riderPayFor(1)).toBe(55);   // 40 + 15
    expect(riderPayFor(5)).toBe(115);
    expect(riderPayFor(10)).toBe(190);
  });

  it("returns whole shillings for the fractional distances OSRM actually returns", () => {
    // An unrounded fee produces values like 132.60000000000002, which then fails the
    // `amount === order.price` check in /api/payments/cash-confirm and cannot be
    // handed over in cash anyway.
    for (const km of [1.13, 2.47, 3.333, 7.9999, 12.0001]) {
      expect(Number.isInteger(deliveryFeeFor(km))).toBe(true);
      expect(Number.isInteger(riderPayFor(km))).toBe(true);
    }
  });

  it("clamps a negative distance instead of paying a negative fee", () => {
    expect(deliveryFeeFor(-5)).toBe(DELIVERY_FEE.baseKes);
    expect(riderPayFor(-5)).toBe(RIDER_PAY.baseKes);
  });

  it("never pays the rider more than the customer is charged", () => {
    // The whole delivery model depends on this spread being positive at every
    // distance — otherwise long jobs cost the platform money on every trip.
    for (let km = 0; km <= 50; km += 0.5) {
      expect(riderPayFor(km)).toBeLessThan(deliveryFeeFor(km));
    }
  });
});

describe("roundKes", () => {
  it("rounds to whole shillings", () => {
    expect(roundKes(132.60000000000002)).toBe(133);
    expect(roundKes(0.4)).toBe(0);
    expect(roundKes(0.5)).toBe(1);
  });
});

describe("haversineKm / billableDistanceKm", () => {
  // Real Nairobi coordinates, GeoJSON order: [longitude, latitude].
  const CBD = [36.8219, -1.2921] as const;
  const WESTLANDS = [36.8065, -1.2673] as const;
  const KAREN = [36.7073, -1.3196] as const;
  const MOMBASA = [39.6682, -4.0435] as const;

  it("matches real-world distances", () => {
    expect(haversineKm(CBD, WESTLANDS)).toBeCloseTo(3.25, 1);
    expect(haversineKm(CBD, KAREN)).toBeCloseTo(13.1, 1);
    // Nairobi to Mombasa is ~440km straight-line — a sanity anchor that catches a
    // wrong Earth radius or a degrees/radians slip.
    expect(haversineKm(CBD, MOMBASA)).toBeCloseTo(440, -1);
  });

  it("returns zero for identical points", () => {
    expect(haversineKm(CBD, CBD)).toBe(0);
    expect(billableDistanceKm(CBD, CBD)).toBe(0);
  });

  it("is symmetric", () => {
    expect(haversineKm(CBD, KAREN)).toBeCloseTo(haversineKm(KAREN, CBD), 10);
  });

  it("reads coordinates as [lng, lat], not [lat, lng]", () => {
    // Near the equator a swapped pair yields a deceptively plausible number
    // (12.98km vs the correct 13.10km for CBD→Karen), so this pins the convention
    // rather than trusting that a wrong answer would look obviously wrong.
    const correct = haversineKm(CBD, KAREN);
    const swapped = haversineKm(
      [CBD[1], CBD[0]] as const,
      [KAREN[1], KAREN[0]] as const
    );
    expect(correct).toBeCloseTo(13.1, 1);
    expect(swapped).not.toBeCloseTo(correct, 1);
  });

  it("applies the road circuity factor", () => {
    const straight = haversineKm(CBD, KAREN);
    expect(billableDistanceKm(CBD, KAREN)).toBeCloseTo(straight * ROAD_CIRCUITY_FACTOR, 1);
  });

  it("always bills at least the straight-line distance", () => {
    // A factor below 1 would under-bill every single order.
    expect(ROAD_CIRCUITY_FACTOR).toBeGreaterThanOrEqual(1);
    for (const dest of [WESTLANDS, KAREN, MOMBASA]) {
      expect(billableDistanceKm(CBD, dest)).toBeGreaterThanOrEqual(haversineKm(CBD, dest));
    }
  });

  it("rounds to 2dp so a stored distance is stable and explainable", () => {
    const km = billableDistanceKm(CBD, KAREN);
    expect(km).toBe(Math.round(km * 100) / 100);
  });
});

describe("computeOrderPricing", () => {
  const base = { laundryPrice: 1000, distanceKm: 5, shopCompletedOrderCount: 0 };

  it("produces the full breakdown for a new shop", () => {
    const p = computeOrderPricing(base);
    expect(p.laundry).toBe(1000);
    expect(p.deliveryFee).toBe(150);           // 50 + 20*5
    expect(p.total).toBe(1150);                // what the rider collects
    expect(p.commissionRate).toBe(0.20);       // 0 completed orders
    expect(p.commissionAmount).toBe(200);      // 20% of laundry only
    expect(p.shopPayout).toBe(800);
    expect(p.riderPayout).toBe(115);           // 40 + 15*5
    expect(p.platformNet).toBe(235);           // 200 commission + 35 spread
  });

  it("takes commission on laundry only, never on the delivery fee", () => {
    // The fee exists to pay the rider; commissioning it would mean earning a cut of
    // money the platform immediately hands over.
    const p = computeOrderPricing(base);
    expect(p.commissionAmount).toBe(roundKes(p.laundry * p.commissionRate));
    expect(p.commissionAmount).toBeLessThan(p.laundry);
  });

  it("reconciles: every shilling collected is allocated", () => {
    // The core ledger invariant. total in == shop + rider + platform out.
    for (const laundryPrice of [0, 1, 350, 1000, 4999]) {
      for (const distanceKm of [0, 1.7, 5, 13.2]) {
        for (const shopCompletedOrderCount of [0, 100, 500]) {
          const p = computeOrderPricing({ laundryPrice, distanceKm, shopCompletedOrderCount });
          expect(p.shopPayout + p.riderPayout + p.platformNet).toBe(p.total);
        }
      }
    }
  });

  it("gives a high-volume shop a bigger payout on an identical order", () => {
    const newShop = computeOrderPricing({ ...base, shopCompletedOrderCount: 0 });
    const bigShop = computeOrderPricing({ ...base, shopCompletedOrderCount: 500 });

    expect(bigShop.shopPayout).toBeGreaterThan(newShop.shopPayout);
    expect(bigShop.total).toBe(newShop.total); // the customer pays the same either way
  });

  it("never charges the customer for the platform's tier decision", () => {
    // Commission changes who keeps the money, not what the customer owes.
    const totals = [0, 100, 500, 5000].map(
      (n) => computeOrderPricing({ ...base, shopCompletedOrderCount: n }).total
    );
    expect(new Set(totals).size).toBe(1);
  });

  it("handles a zero-price order without producing negative payouts", () => {
    const p = computeOrderPricing({ ...base, laundryPrice: 0 });
    expect(p.laundry).toBe(0);
    expect(p.commissionAmount).toBe(0);
    expect(p.shopPayout).toBe(0);
    expect(p.total).toBe(p.deliveryFee); // still owes delivery
  });

  it("clamps a negative laundry price rather than crediting the customer", () => {
    const p = computeOrderPricing({ ...base, laundryPrice: -500 });
    expect(p.laundry).toBe(0);
    expect(p.total).toBeGreaterThanOrEqual(0);
  });

  it("retains the distance used, so a disputed charge can be explained", () => {
    const p = computeOrderPricing({ ...base, distanceKm: 7.42 });
    expect(p.distanceKm).toBe(7.42);
  });

  it("returns whole shillings for every field", () => {
    const p = computeOrderPricing({ laundryPrice: 777, distanceKm: 3.14159, shopCompletedOrderCount: 137 });
    for (const field of ["laundry", "deliveryFee", "total", "commissionAmount", "shopPayout", "riderPayout", "platformNet"] as const) {
      expect(Number.isInteger(p[field])).toBe(true);
    }
  });
});
