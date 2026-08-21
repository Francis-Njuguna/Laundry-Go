/**
 * Delivery OTP: issue, verify, override.
 *
 * See DECISIONS.md section 8. The rules that matter:
 *  - the plaintext code exists for exactly as long as it takes to send it, and is
 *    never stored or returned in an API response;
 *  - only a hash is persisted, for the same reason User stores `passwordHash`;
 *  - comparison is constant-time, so response timing does not leak the code.
 */
import crypto from "crypto";
import {
  DELIVERY_OTP_LENGTH,
  DELIVERY_OTP_MAX_ATTEMPTS,
  DELIVERY_OTP_TTL_MINUTES,
  type DeliveryOtpFailure,
  type DeliveryOtpState,
} from "@laundrygo/shared";

/**
 * Cryptographically random, not Math.random(): a predictable code is no gate.
 * randomInt avoids the modulo bias a naive `% 10` over random bytes introduces.
 */
export function generateDeliveryOtp(): string {
  let code = "";
  for (let i = 0; i < DELIVERY_OTP_LENGTH; i++) {
    code += crypto.randomInt(0, 10).toString();
  }
  return code;
}

/**
 * SHA-256 rather than bcrypt, deliberately. bcrypt's cost is there to slow offline
 * attacks on a stolen hash of a *low-entropy, long-lived, reused* secret. This code
 * is single-use, expires in an hour, and is bounded to 5 online attempts; the real
 * defence is the attempt counter. A fast hash also keeps the doorstep check snappy.
 */
export function hashDeliveryOtp(code: string): string {
  return crypto.createHash("sha256").update(code).digest("hex");
}

export function issueDeliveryOtp(now = new Date()): {
  code: string;
  state: DeliveryOtpState;
} {
  const code = generateDeliveryOtp();
  return {
    code,
    state: {
      hash: hashDeliveryOtp(code),
      issuedAt: now,
      expiresAt: new Date(now.getTime() + DELIVERY_OTP_TTL_MINUTES * 60_000),
      attempts: 0,
    },
  };
}

export type VerifyResult =
  | { ok: true; state: DeliveryOtpState }
  | { ok: false; reason: DeliveryOtpFailure; state?: DeliveryOtpState };

/**
 * Checks a supplied code against the order's stored state.
 *
 * Returns the updated state rather than mutating: the caller persists it, so a
 * failed attempt still increments the counter on the order. Without that, the
 * attempt limit is decorative.
 */
export function verifyDeliveryOtp(
  state: DeliveryOtpState | undefined | null,
  supplied: string | undefined,
  now = new Date()
): VerifyResult {
  if (!supplied) {
    // An owner override is the escape hatch for a customer who cannot supply a code
    // (phone off, neighbour took the laundry). It has to satisfy the gate on its own,
    // or the override does nothing and the rider is still stuck holding the goods.
    if (state?.overriddenBy) return { ok: true, state };
    return { ok: false, reason: "missing" };
  }
  if (!state?.hash) return { ok: false, reason: "not_issued" };
  if (state.verifiedAt) return { ok: true, state };
  if (state.overriddenBy) return { ok: true, state };
  if (state.attempts >= DELIVERY_OTP_MAX_ATTEMPTS) {
    return { ok: false, reason: "locked", state };
  }
  if (state.expiresAt.getTime() <= now.getTime()) {
    return { ok: false, reason: "expired", state };
  }

  const suppliedHash = hashDeliveryOtp(supplied.trim());
  const a = Buffer.from(suppliedHash, "hex");
  const b = Buffer.from(state.hash, "hex");
  // timingSafeEqual throws on a length mismatch, which only happens if the stored
  // hash is corrupt — treat that as a mismatch rather than a 500.
  const matches = a.length === b.length && crypto.timingSafeEqual(a, b);

  if (!matches) {
    return {
      ok: false,
      reason: "mismatch",
      state: { ...state, attempts: state.attempts + 1 },
    };
  }

  return { ok: true, state: { ...state, verifiedAt: now } };
}

/** Shop-owner override, audit-logged on the order. See DECISIONS.md section 14. */
export function overrideDeliveryOtp(
  state: DeliveryOtpState | undefined | null,
  ownerUserId: string,
  reason: string,
  now = new Date()
): DeliveryOtpState {
  const base: DeliveryOtpState = state ?? {
    hash: "",
    issuedAt: now,
    expiresAt: now,
    attempts: 0,
  };
  return { ...base, overriddenBy: ownerUserId, overrideReason: reason };
}
