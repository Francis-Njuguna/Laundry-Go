/**
 * Delivery OTP — generation, hashing, verification, expiry, lockout, override.
 *
 * The gate this protects is the moment cash is declared collected, so the tests
 * assert the security properties (plaintext never stored, attempts bounded, expiry
 * enforced) rather than just the happy path.
 */
import { describe, it, expect } from "vitest";
import {
  DELIVERY_OTP_LENGTH,
  DELIVERY_OTP_MAX_ATTEMPTS,
  DELIVERY_OTP_TTL_MINUTES,
  isDeliveryOtpSatisfied,
  type DeliveryOtpState,
} from "@laundrygo/shared";
import {
  generateDeliveryOtp,
  hashDeliveryOtp,
  issueDeliveryOtp,
  verifyDeliveryOtp,
  overrideDeliveryOtp,
} from "../../backend/src/services/deliveryOtp";

describe("generateDeliveryOtp", () => {
  it("produces a code of the configured length, digits only", () => {
    for (let i = 0; i < 50; i++) {
      const code = generateDeliveryOtp();
      expect(code).toHaveLength(DELIVERY_OTP_LENGTH);
      expect(code).toMatch(/^\d+$/);
    }
  });

  it("does not repeat itself across many draws", () => {
    // Not a randomness proof, but a hardcoded or time-seeded value would collapse
    // this to a handful of distinct codes.
    const codes = new Set(Array.from({ length: 300 }, () => generateDeliveryOtp()));
    expect(codes.size).toBeGreaterThan(250);
  });

  it("covers all ten digits, so no digit is unreachable", () => {
    // A modulo-bias or off-by-one in the RNG bounds typically drops 0 or 9.
    const seen = new Set(
      Array.from({ length: 500 }, () => generateDeliveryOtp()).join("").split("")
    );
    expect(seen.size).toBe(10);
  });
});

describe("issueDeliveryOtp", () => {
  it("returns the plaintext once and stores only a hash", () => {
    const { code, state } = issueDeliveryOtp();

    expect(state.hash).toBe(hashDeliveryOtp(code));
    // The state that goes to the database must not contain the code anywhere.
    expect(JSON.stringify(state)).not.toContain(code);
  });

  it("sets expiry to the configured TTL and starts with no attempts", () => {
    const now = new Date("2026-01-01T12:00:00.000Z");
    const { state } = issueDeliveryOtp(now);

    expect(state.issuedAt).toEqual(now);
    expect(state.expiresAt.getTime() - now.getTime()).toBe(
      DELIVERY_OTP_TTL_MINUTES * 60_000
    );
    expect(state.attempts).toBe(0);
    expect(state.verifiedAt).toBeUndefined();
  });
});

describe("verifyDeliveryOtp", () => {
  it("accepts the correct code and stamps verifiedAt", () => {
    const now = new Date("2026-01-01T12:00:00.000Z");
    const { code, state } = issueDeliveryOtp(now);

    const result = verifyDeliveryOtp(state, code, now);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.state.verifiedAt).toEqual(now);
  });

  it("rejects a wrong code and increments the attempt counter", () => {
    const { code, state } = issueDeliveryOtp();
    const wrong = code === "000000" ? "111111" : "000000";

    const result = verifyDeliveryOtp(state, wrong);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("mismatch");
      // Persisted by the caller — without this the attempt limit does nothing.
      expect(result.state?.attempts).toBe(1);
    }
  });

  it("rejects a missing code rather than treating it as a pass", () => {
    const { state } = issueDeliveryOtp();
    const result = verifyDeliveryOtp(state, undefined);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("missing");
  });

  it("reports not_issued when the order has no code at all", () => {
    const result = verifyDeliveryOtp(undefined, "123456");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("not_issued");
  });

  it("rejects a correct code after expiry", () => {
    const now = new Date("2026-01-01T12:00:00.000Z");
    const { code, state } = issueDeliveryOtp(now);
    const later = new Date(now.getTime() + (DELIVERY_OTP_TTL_MINUTES + 1) * 60_000);

    const result = verifyDeliveryOtp(state, code, later);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("expired");
  });

  it("accepts a correct code in the last second before expiry", () => {
    const now = new Date("2026-01-01T12:00:00.000Z");
    const { code, state } = issueDeliveryOtp(now);
    const justInTime = new Date(state.expiresAt.getTime() - 1);

    expect(verifyDeliveryOtp(state, code, justInTime).ok).toBe(true);
  });

  it("locks after the configured number of wrong attempts", () => {
    const { code, state } = issueDeliveryOtp();
    const wrong = code === "000000" ? "111111" : "000000";

    let current: DeliveryOtpState = state;
    for (let i = 0; i < DELIVERY_OTP_MAX_ATTEMPTS; i++) {
      const r = verifyDeliveryOtp(current, wrong);
      expect(r.ok).toBe(false);
      if (!r.ok && r.state) current = r.state;
    }

    // The correct code no longer helps — the gate is closed until a new one is sent.
    const afterLock = verifyDeliveryOtp(current, code);
    expect(afterLock.ok).toBe(false);
    if (!afterLock.ok) expect(afterLock.reason).toBe("locked");
  });

  it("ignores surrounding whitespace, which SMS clients love to add", () => {
    const { code, state } = issueDeliveryOtp();
    expect(verifyDeliveryOtp(state, `  ${code} `).ok).toBe(true);
  });

  it("is idempotent once verified, so a retried request still succeeds", () => {
    const now = new Date("2026-01-01T12:00:00.000Z");
    const { code, state } = issueDeliveryOtp(now);
    const first = verifyDeliveryOtp(state, code, now);
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    // A network retry must not be read as a second attempt, nor fail because the
    // code is now spent.
    const again = verifyDeliveryOtp(first.state, code, now);
    expect(again.ok).toBe(true);
  });

  it("does not accept a code that merely hashes to a similar prefix", () => {
    const { state } = issueDeliveryOtp();
    // Truncated/padded variants must fail, not pass on a partial comparison.
    expect(verifyDeliveryOtp(state, state.hash).ok).toBe(false);
    expect(verifyDeliveryOtp(state, state.hash.slice(0, 6)).ok).toBe(false);
  });

  it("treats a corrupt stored hash as a mismatch rather than throwing", () => {
    // timingSafeEqual throws on length mismatch; a bad row must not 500 the route.
    const bad: DeliveryOtpState = {
      hash: "not-a-valid-sha256",
      issuedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
      attempts: 0,
    };
    expect(() => verifyDeliveryOtp(bad, "123456")).not.toThrow();
    expect(verifyDeliveryOtp(bad, "123456").ok).toBe(false);
  });
});

describe("overrideDeliveryOtp", () => {
  it("records who overrode it and why", () => {
    const { state } = issueDeliveryOtp();
    const overridden = overrideDeliveryOtp(state, "owner-123", "customer phone off");

    expect(overridden.overriddenBy).toBe("owner-123");
    expect(overridden.overrideReason).toBe("customer phone off");
  });

  it("works on an order that never had a code issued", () => {
    const overridden = overrideDeliveryOtp(undefined, "owner-123", "no code sent");
    expect(overridden.overriddenBy).toBe("owner-123");
  });
});

describe("isDeliveryOtpSatisfied", () => {
  it("is false with no state and false for an unverified code", () => {
    expect(isDeliveryOtpSatisfied(undefined)).toBe(false);
    expect(isDeliveryOtpSatisfied(issueDeliveryOtp().state)).toBe(false);
  });

  it("is true once verified, and true when overridden", () => {
    const now = new Date();
    const { code, state } = issueDeliveryOtp(now);
    const verified = verifyDeliveryOtp(state, code, now);
    expect(verified.ok).toBe(true);
    if (verified.ok) expect(isDeliveryOtpSatisfied(verified.state)).toBe(true);

    expect(
      isDeliveryOtpSatisfied(overrideDeliveryOtp(state, "owner-1", "reason"))
    ).toBe(true);
  });
});

describe("verifyDeliveryOtp honours an owner override", () => {
  // isDeliveryOtpSatisfied already knew about overrides, but verifyDeliveryOtp — the
  // function the delivery route actually calls — did not, so an authorised handover was
  // still refused at the door. That made the escape hatch decorative.
  it("passes with no code supplied at all, the realistic case", () => {
    const overridden = overrideDeliveryOtp(
      issueDeliveryOtp().state,
      "owner-user-id",
      "Customer phone unreachable, neighbour signed for it"
    );
    expect(verifyDeliveryOtp(overridden, undefined).ok).toBe(true);
  });

  it("passes even after the attempt limit is spent", () => {
    // A rider who burned all attempts on a wrong code is precisely who needs the
    // owner to step in; a lockout outranking the override would strand them.
    let state = issueDeliveryOtp().state;
    for (let i = 0; i < DELIVERY_OTP_MAX_ATTEMPTS; i++) {
      const r = verifyDeliveryOtp(state, "000000");
      if (r.state) state = r.state;
    }
    expect(verifyDeliveryOtp(state, "000000").ok).toBe(false);

    const overridden = overrideDeliveryOtp(state, "owner-user-id", "Attempts exhausted at door");
    expect(verifyDeliveryOtp(overridden, undefined).ok).toBe(true);
  });

  it("passes on an expired code", () => {
    const issuedAt = new Date("2026-01-01T10:00:00Z");
    const { state } = issueDeliveryOtp(issuedAt);
    const wellPastExpiry = new Date(issuedAt.getTime() + 10 * 60 * 60 * 1000);
    expect(verifyDeliveryOtp(state, "000000", wellPastExpiry).ok).toBe(false);

    const overridden = overrideDeliveryOtp(state, "owner-user-id", "Code expired in traffic");
    expect(verifyDeliveryOtp(overridden, undefined, wellPastExpiry).ok).toBe(true);
  });
});
