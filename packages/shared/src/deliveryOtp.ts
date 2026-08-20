// Delivery OTP — the code the customer gives the rider to prove hand-over.
//
// See DECISIONS.md section 8. Only the shape and policy live here; generation,
// hashing and verification are server-side (backend/src/services/deliveryOtp.ts) so
// the plaintext never crosses the network to the rider app. A code the rider app can
// read is not a gate.

/** Digits in a delivery code. 6, not 4: a 4-digit code is 10k guesses. */
export const DELIVERY_OTP_LENGTH = 6;

/**
 * How long a code stays valid. Long enough for an SMS to arrive and a doorstep
 * conversation to happen, short enough that a code screenshotted on a previous
 * order is useless.
 */
export const DELIVERY_OTP_TTL_MINUTES = 60;

/**
 * Verification attempts allowed per order before the code is locked and must be
 * resent. Without a bound, six digits is only a million tries for a script — the
 * hash protects the code at rest, not against online guessing.
 */
export const DELIVERY_OTP_MAX_ATTEMPTS = 5;

/** Shape stored on the order. Never serialise `hash` to a client. */
export interface DeliveryOtpState {
  hash: string;
  issuedAt: Date;
  expiresAt: Date;
  attempts: number;
  verifiedAt?: Date;
  /** Set when a shop owner overrode the gate — see DECISIONS.md section 14. */
  overriddenBy?: string;
  overrideReason?: string;
}

export type DeliveryOtpFailure =
  | "missing"      // no code supplied by the rider
  | "not_issued"   // order has no code (never entered DeliveryEnRoute)
  | "expired"
  | "locked"       // too many wrong attempts
  | "mismatch";

export const DELIVERY_OTP_FAILURE_MESSAGES: Record<DeliveryOtpFailure, string> = {
  missing: "A delivery code is required to mark this order delivered.",
  not_issued: "No delivery code has been issued for this order yet.",
  expired: "That delivery code has expired. Ask for a new one to be sent.",
  locked: "Too many incorrect attempts. A new code must be sent.",
  mismatch: "That delivery code is not correct.",
};

/** True when the code is spent — verified, or overridden by the shop owner. */
export function isDeliveryOtpSatisfied(state?: DeliveryOtpState | null): boolean {
  if (!state) return false;
  return !!state.verifiedAt || !!state.overriddenBy;
}
