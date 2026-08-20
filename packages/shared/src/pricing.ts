// Pricing, commission and rider pay — the single source of truth for money.
//
// Every rate in this file was a business decision; see DECISIONS.md sections 3, 4
// and 6. Nothing here may be redefined in an app or in the backend, for the same
// reason the order state machine lives in this package: the server computes what a
// customer owes and the UI shows it, and the two must not drift.
//
// All amounts are whole KES. Money is never held as a float — see roundKes.

// ─── Commission ──────────────────────────────────────────────────────────────

/**
 * Commission tiers, by the shop's **lifetime completed order count**.
 *
 * Cancelled and Rejected orders deliberately do not count, so a shop cannot farm
 * its way to a cheaper rate with orders that never earned the platform anything.
 *
 * Ordered highest-threshold-first so the first match wins.
 */
export const COMMISSION_TIERS: readonly { minCompletedOrders: number; rate: number }[] =
  Object.freeze([
    { minCompletedOrders: 500, rate: 0.10 },
    { minCompletedOrders: 100, rate: 0.15 },
    { minCompletedOrders: 0, rate: 0.20 },
  ]);

/**
 * The commission rate a shop earns at a given lifetime completed-order count.
 *
 * The rate is **locked onto each order when it is created** and never recomputed:
 * crossing a tier boundary does not re-rate past orders. That was chosen over
 * retroactive monthly re-rating specifically so commission can be finalised at
 * order time and a shop's payout is never rewritten after the fact.
 */
export function commissionRateFor(completedOrderCount: number): number {
  // Negative counts would fall through every threshold and return undefined.
  const count = Math.max(0, Math.floor(completedOrderCount));
  const tier = COMMISSION_TIERS.find((t) => count >= t.minCompletedOrders);
  // COMMISSION_TIERS always ends at 0, so this is unreachable — but an exhaustive
  // fallback beats a silent `undefined * price = NaN` if someone edits the table.
  return tier ? tier.rate : COMMISSION_TIERS[COMMISSION_TIERS.length - 1].rate;
}

// ─── Delivery fee and rider pay ──────────────────────────────────────────────

/** What the customer is charged for delivery. */
export const DELIVERY_FEE = Object.freeze({
  baseKes: 50,
  perKmKes: 20,
});

/**
 * What the rider is paid for the job. Lower than what the customer pays; the
 * platform keeps the spread.
 *
 * This replaces a hardcoded `RIDER_FEE_PER_JOB = 100` that lived inside the
 * earnings route handler, where a flat fee meant a 15km pickup paid exactly the
 * same as a 1km one.
 */
export const RIDER_PAY = Object.freeze({
  baseKes: 40,
  perKmKes: 15,
});

/**
 * Money is rounded to whole KES at every boundary.
 *
 * Distances come from OSRM as floats, so an unrounded fee produces values like
 * 132.60000000000002 — which then fails `amount === order.price` in
 * /api/payments/cash-confirm, and cannot be paid in cash anyway since there are no
 * subdivisions of the shilling in circulation.
 */
export function roundKes(amount: number): number {
  return Math.round(amount);
}

/** Customer-facing delivery fee for a road distance in km. */
export function deliveryFeeFor(distanceKm: number): number {
  const km = Math.max(0, distanceKm);
  return roundKes(DELIVERY_FEE.baseKes + DELIVERY_FEE.perKmKes * km);
}

/** Rider pay for a road distance in km. */
export function riderPayFor(distanceKm: number): number {
  const km = Math.max(0, distanceKm);
  return roundKes(RIDER_PAY.baseKes + RIDER_PAY.perKmKes * km);
}

// ─── Distance ────────────────────────────────────────────────────────────────

/**
 * Multiplier applied to straight-line distance to approximate road distance.
 *
 * The delivery fee is money, so the distance behind it must be computed
 * server-side — a client-supplied `distanceKm` could be forged to 0 to dodge the
 * fee. That rules out reusing the OSRM figure the rider app already has.
 *
 * Calling OSRM from the backend was rejected too: it would put a rate-limited
 * public service on the order-creation path (an outage there would block all new
 * orders), and it would be the first network call and first HTTP client in the
 * backend, contradicting the keyless browser-side maps design in AGENTS.md rule 5.
 *
 * 1.35 is the conventional circuity factor for dense urban road networks. It is
 * an estimate: quoting a fee from geometry means a genuinely winding route is
 * slightly under-charged, which is preferred over a customer seeing the price move
 * because a third-party routing service was consulted.
 */
export const ROAD_CIRCUITY_FACTOR = 1.35;

const EARTH_RADIUS_KM = 6371;

/** Great-circle distance between two [lng, lat] pairs, in km. */
export function haversineKm(
  from: readonly [number, number],
  to: readonly [number, number]
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  // GeoJSON order is [longitude, latitude] — reversing these is the classic bug
  // here, and it silently yields a plausible-looking wrong distance.
  const [lng1, lat1] = from;
  const [lng2, lat2] = to;

  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;

  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Billable road distance between two GeoJSON points, in km.
 *
 * Rounded to 2dp so the stored value is stable and explainable in a dispute.
 */
export function billableDistanceKm(
  from: readonly [number, number],
  to: readonly [number, number]
): number {
  return Math.round(haversineKm(from, to) * ROAD_CIRCUITY_FACTOR * 100) / 100;
}

// ─── Whole-order breakdown ───────────────────────────────────────────────────

export interface OrderPricing {
  /** Sum of the shop's service prices. */
  laundry: number;
  /** Charged to the customer on top of laundry, funds the rider. */
  deliveryFee: number;
  /** What the customer owes — this is the amount collected at the door. */
  total: number;
  /** Road km used for the fee, retained so a disputed charge can be explained. */
  distanceKm: number;
  /** Commission rate locked in at order creation. */
  commissionRate: number;
  /** Platform's cut of the laundry price. */
  commissionAmount: number;
  /** Owed to the shop once settled. */
  shopPayout: number;
  /** Owed to the rider once settled. */
  riderPayout: number;
  /** Platform's net after paying the rider out of the delivery fee. */
  platformNet: number;
}

/**
 * Computes the full money breakdown for an order.
 *
 * Commission is taken on the **laundry price only**, not the delivery fee: the fee
 * exists to pay the rider, and taking a cut of it would mean the platform earning
 * commission on money it immediately hands over.
 */
export function computeOrderPricing(params: {
  laundryPrice: number;
  distanceKm: number;
  shopCompletedOrderCount: number;
}): OrderPricing {
  const laundry = roundKes(Math.max(0, params.laundryPrice));
  const distanceKm = Math.max(0, params.distanceKm);

  const deliveryFee = deliveryFeeFor(distanceKm);
  const riderPayout = riderPayFor(distanceKm);

  const commissionRate = commissionRateFor(params.shopCompletedOrderCount);
  const commissionAmount = roundKes(laundry * commissionRate);

  return {
    laundry,
    deliveryFee,
    total: laundry + deliveryFee,
    distanceKm,
    commissionRate,
    commissionAmount,
    shopPayout: laundry - commissionAmount,
    riderPayout,
    // The delivery spread is (50-40) + (20-15)*km = 10 + 5*km, so it widens with
    // distance and is never negative — the customer's per-km rate is above the
    // rider's by design. Verified across 0-20km.
    platformNet: commissionAmount + (deliveryFee - riderPayout),
  };
}
