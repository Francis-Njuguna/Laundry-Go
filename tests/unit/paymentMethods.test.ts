/**
 * The payment-method gate.
 *
 * Guards a real defect: the Order schema accepts "card" | "mobile_money" | "cash",
 * but no payment provider is integrated, so nothing can ever mark a card or
 * mobile-money order paid. Since Delivered → Completed is gated on settlement, an
 * order placed with either method could never complete — it sat at Delivered
 * forever. The customer app offered all three in a dropdown.
 *
 * These tests pin the contract rather than the current value of the list: when
 * M-Pesa is integrated and added to ENABLED_PAYMENT_METHODS, they should keep
 * passing. What must never happen is a method being *offered* that cannot settle.
 */
import { describe, it, expect } from "vitest";
import {
  PAYMENT_METHODS,
  ENABLED_PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  isPaymentMethodEnabled,
  type PaymentMethod,
} from "@laundrygo/shared";

describe("payment methods", () => {
  it("recognises exactly the three methods the schema persists", () => {
    // Mongo documents already carry these values; dropping one from the type would
    // orphan historical orders.
    expect([...PAYMENT_METHODS].sort()).toEqual(["card", "cash", "mobile_money"]);
  });

  it("only enables methods that the schema recognises", () => {
    for (const method of ENABLED_PAYMENT_METHODS) {
      expect(PAYMENT_METHODS).toContain(method);
    }
  });

  it("enables at least one method, or no order could ever be placed", () => {
    expect(ENABLED_PAYMENT_METHODS.length).toBeGreaterThan(0);
  });

  it("labels every method, including ones not currently offered", () => {
    for (const method of PAYMENT_METHODS) {
      expect(PAYMENT_METHOD_LABELS[method]).toBeTruthy();
    }
  });

  describe("isPaymentMethodEnabled", () => {
    it("accepts every enabled method", () => {
      for (const method of ENABLED_PAYMENT_METHODS) {
        expect(isPaymentMethodEnabled(method)).toBe(true);
      }
    });

    it("rejects methods that are recognised but not enabled", () => {
      const disabled = PAYMENT_METHODS.filter(
        (m) => !(ENABLED_PAYMENT_METHODS as readonly PaymentMethod[]).includes(m)
      );
      for (const method of disabled) {
        expect(isPaymentMethodEnabled(method)).toBe(false);
      }
    });

    it("rejects unknown strings", () => {
      expect(isPaymentMethodEnabled("bitcoin")).toBe(false);
      expect(isPaymentMethodEnabled("")).toBe(false);
      expect(isPaymentMethodEnabled("CASH")).toBe(false); // case-sensitive on purpose
    });
  });

  // The current state of the world. This test is expected to be UPDATED — not
  // deleted — when a provider is integrated: change the expectation, and the
  // contract tests above still hold.
  it("is cash-only until payment rails are integrated (DECISIONS.md §10)", () => {
    expect([...ENABLED_PAYMENT_METHODS]).toEqual(["cash"]);
    expect(isPaymentMethodEnabled("mobile_money")).toBe(false);
    expect(isPaymentMethodEnabled("card")).toBe(false);
  });
});
