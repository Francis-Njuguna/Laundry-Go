// Payment methods — single source of truth for which rails actually work.
//
// The Order/Payment schemas have always accepted "card" | "mobile_money" | "cash",
// but no payment provider is integrated: there is no Stripe or M-Pesa SDK in the
// tree and no code that talks to either. Only cash can reach a settled state, via
// the rider's confirmation on delivery.
//
// That gap was silently reachable from the customer app, which offered all three in
// a dropdown. Choosing M-Pesa produced an order that could never be completed —
// Delivered → Completed is gated on payment reaching "paid", and nothing could ever
// mark a card or mobile-money order paid. Orders stuck at Delivered forever.
//
// So the enum keeps all three (the values are persisted on historical orders and
// the aggregator work will re-enable them), and this module says which are
// *currently selectable*. Server validation and the customer UI both read from
// here, so the two cannot drift.

export type PaymentMethod = "card" | "mobile_money" | "cash";

/** Every method the schema recognises, including ones not currently offered. */
export const PAYMENT_METHODS: readonly PaymentMethod[] = Object.freeze([
  "card",
  "mobile_money",
  "cash",
]);

/**
 * Methods a customer may actually choose right now.
 *
 * Cash-only until the payment rails are chosen and integrated — see DECISIONS.md
 * section 10. Add a method here only once an order paid by it can genuinely reach
 * Completed end to end.
 */
export const ENABLED_PAYMENT_METHODS: readonly PaymentMethod[] = Object.freeze([
  "cash",
]);

/** Human labels for the selectable methods. */
export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "Cash on Delivery",
  mobile_money: "Mobile Money (M-Pesa)",
  card: "Credit/Debit Card",
};

export function isPaymentMethodEnabled(method: string): method is PaymentMethod {
  return (ENABLED_PAYMENT_METHODS as readonly string[]).includes(method);
}
