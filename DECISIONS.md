# LaundryGo — Product Decisions

Answers captured from the product owner, in the order they were settled. Agents
should treat this as the source of truth for *intent*; `AGENTS.md` covers how the
code currently works. Where the two disagree, the code is behind and needs fixing.

Status legend: **DECIDED** / **DEFAULTED** (agent's judgement, unconfirmed) / **OPEN**

---

## 1. What this is — DECIDED

A **real product launching to actual users in Kenya**. Priorities are security,
payments and reliability, not demo polish. Nothing may ship that only appears to
work.

## 2. Revenue model — DECIDED

**Commission taken as a percentage of each order.**

## 3. Commission structure — DECIDED

**Tiered by volume, rate drops as a shop does more orders.**

| Lifetime completed orders | Commission |
|---|---|
| 0 – 99 | 20% |
| 100 – 499 | 15% |
| 500+ | 10% |

Rules:
- Volume is **lifetime completed orders**, counted per shop.
- Thresholds count **Completed only** — never Cancelled or Rejected, so a shop
  cannot farm its tier with self-cancelled orders.
- **Rolling to date, applied going forward.** Each order locks the tier the shop
  had reached at creation time. No retroactive re-rating, no month-end re-billing.
- Because the rate is locked per order, the commission rate and amount must be
  **persisted on the Order document** — never recomputed from the shop's current
  tier, or historical revenue silently rewrites itself.

Implementation note: tiers belong in one exported config constant (single source of
truth, tunable without hunting through handlers). The current hardcoded
`RIDER_FEE_PER_JOB = 100` inside `backend/src/routes/rider.routes.ts:219` is the
anti-pattern to avoid repeating.

## 4b. Delivery distance — DECIDED

Distance is computed **server-side** as haversine × `ROAD_CIRCUITY_FACTOR` (1.35),
from the pickup and dropoff GeoJSON points. Exported from
`packages/shared/src/pricing.ts` as `billableDistanceKm`.

Rejected alternatives, and why:
- **Backend calls OSRM** — accurate road km, but puts a rate-limited public service
  on the order-creation path (an OSRM outage would block all new orders) and would
  introduce the first HTTP client into the backend, contradicting the keyless
  browser-side maps design (AGENTS.md rule 5).
- **Client sends the OSRM distance it already has** — free and accurate, but the fee
  is money: a customer could forge `distanceKm: 0` and pay the 50 KES base only.
- **Client sends OSRM, server verifies against haversine** — all the complexity of
  both, and the server needs the haversine anyway.

Accepted cost: a genuinely winding route is slightly under-charged. Preferred over a
quote that moves because a third-party service was consulted.

## 5. Who collects the money — DECIDED (intent) / OPEN (mechanism)

Intent: **split at payment time** — shop and platform each get their share
automatically.

**Constraint the intent collides with, verified:**
- M-Pesa's own Daraja API has **no split-payment capability**. STK Push collects
  into a single paybill/till. Native options are collect-then-B2C-payout, or the
  shop collecting on its own till.
- Automatic splitting exists only via an **aggregator with subaccounts** layered on
  top of M-Pesa (Flutterwave, Kopo Kopo, Paystack, etc.). Current Kenya
  availability, fees and settlement timing all need verifying before committing.
- **Cash cannot be split at all.** A rider holding 1,000 KES at the door has
  undivided money no matter what the digital path does.

## 5b. Settlement mechanism — DECIDED

**Model the per-order money ledger now; run the pilot on cash; defer the choice of
digital rails.** See section 10 for the full decision and rationale.

---

## 6. Delivery fee — DECIDED

**Charged to the customer, on top of the laundry price, and it funds the rider.**
Distance-based on both sides, with the platform keeping a small spread.

| | Base | Per km |
|---|---|---|
| Customer pays | 50 KES | 20 KES |
| Rider receives | 40 KES | 15 KES |

Rules:
- Distance measured **pickup → dropoff** (what the customer intuitively expects),
  not the rider's full round trip out to the shop.
- Use **OSRM road distance**, not straight-line. Haversine under-reads real Nairobi
  road distance by roughly 20-40%, which would systematically underpay riders on
  every job. OSRM is already wired up in `packages/ui/src/maps/routing.ts` for the
  frontend; the backend needs its own call since the fee must be server-computed
  (never trust a client-supplied distance or fee — same rule as `amount` in
  settlement).
- Both fee and rider payout must be **persisted on the Order** at creation, for the
  same reason as the commission rate: rates change, historical orders must not.
- Retire `RIDER_FEE_PER_JOB = 100` (`backend/src/routes/rider.routes.ts:219`) and
  the `/me/earnings` maths built on it — earnings must sum the per-order recorded
  payouts, not multiply a job count by a constant.

### Resulting order total

```
customer_total = laundry_price + delivery_fee
               = laundry_price + (50 + 20 × road_km)

platform_revenue = commission (tier% × laundry_price)
                 + delivery_spread (10 + 5 × road_km)

shop_receives    = laundry_price − commission
rider_receives   = 40 + 15 × road_km
```

Note `order.price` currently means *laundry only*. Introducing a delivery fee means
the settlement checks that compare `amount !== order.price`
(`backend/src/index.ts:78`) must be revisited to compare against the customer total,
or they will reject every correct payment.

---

## 7. Launch shape — DECIDED

**No fixed date — it ships when it is genuinely ready.** Optimise for correctness
over speed; do not cut corners to hit a date. No pressure to defer a real fix.

## 8. Delivery OTP — DECIDED (must-fix before real users)

Current state is **security theatre and must not reach real users**: the rider app
collects a code (`apps/rider-app/src/pages/ActiveJob.tsx:174`) and the backend
parses `proofOtp` then never reads it (`backend/src/routes/rider.routes.ts:105`).
Any rider can mark an order Delivered with no code — which on cash orders also
flips `paymentStatus` to `paid` and auto-completes it. That is the exact moment
money is declared collected, with no evidence behind it.

Required behaviour:
- **Delivery leg only.** No pickup code.
- Code is **generated server-side when the order enters `DeliveryEnRoute`**.
- Delivered to the customer by **SMS/push**.
- The rider **must** enter it; `Delivered` is rejected without a valid code.
- Verification is **server-side**. The code must never be returned to the rider
  app in any API response, or the check is trivially bypassed.

Implementation notes:
- Store a **hash** of the code on the order, not the plaintext — same reasoning as
  `passwordHash` on User. Keep the issued timestamp for expiry/audit.
- **Blocking dependency: SMS is not actually wired up.** `services/notifications.ts`
  logs to console unless Twilio credentials exist, so today the customer would
  never receive the code. A real provider (Africa's Talking is the sensible Kenyan
  choice) must be connected before the OTP gate can be switched on, or every
  delivery becomes unmarkable.
- Rate-limit verification attempts, or the code is brute-forceable — a 4-digit code
  with unlimited tries is not a gate.
- No escape hatch was specified. Flag before launch: when a customer's phone is off
  or a neighbour receives the laundry, the rider is currently stuck holding goods
  they cannot hand over. An **audit-logged** admin/owner override is the likely
  answer; an unlogged one would recreate the present hole.

---

## 9. Failure paths — DECIDED

**Scope: reassignment only.** A stuck job must be recoverable. Disputes (damage,
loss) and customer no-shows are handled **off-app** for now — no `Disputed`,
`DeliveryFailed` or `NoShow` status is being added at this stage.

### Detection

Stale rider GPS on an active job. The Redis key `rider:location:<userId>` already
expires after 60s without an update (`backend/src/socket/socketHandler.ts:72`), so a
missing key on a rider holding an active order *is* the staleness signal.

**Threshold: 10 minutes.** The 60s TTL is far too aggressive to act on — riders go
dark routinely inside apartment blocks and basement parking. 10 minutes survives
normal signal loss without leaving a customer waiting an hour.

**Only sweep these statuses:** `PickupEnRoute`, `ArrivedPickup`, `DeliveryEnRoute`.
Never during the shop stages (`AtLaundry` → `ReadyForDelivery`) — the rider is not
supposed to be moving then, so staleness carries no information.

**Auto-flag, do not auto-release.** The sweeper marks the order as needing attention
and notifies the shop owner, who confirms the release. Fully automatic release can
yank a job off a rider mid-handover on one bar of signal, and there is no undo. Same
detection cost, human in the loop on the destructive half.

### What a released order becomes — leg-dependent

| Abandoned | Action |
|---|---|
| **Before `PickedUp`** | Rewind to `Accepted`. Nothing physical has moved; this is genuinely a fresh assignment. |
| **At or after `PickedUp`** | Null the `riderId`, **leave status untouched.** The shop keeps washing. |

Rejected alternative — *always* rewinding to `Accepted` — for three concrete
reasons:
1. `ORDER_STATUS_TRANSITIONS` contains no backwards edges, so
   `isValidTransition(Washing, Accepted)` is false. The sweeper would have to bypass
   the state machine every route currently respects. Bypasses are what produced the
   fake OTP.
2. It is operationally wrong after pickup: the path forward from `Accepted` runs
   → `RiderAssigned` → `PickupEnRoute` → `ArrivedPickup` → `PickedUp`, i.e. it would
   send the new rider to collect laundry from the customer's house when the clothes
   are already in the shop's washer.
3. `Accepted` is in `CUSTOMER_NOTIFY_STATUSES`, so the customer gets a second
   "Order update: Accepted" notification mid-wash.

The post-pickup case is consistent with a decision already in the code:
`RIDER_ACTIVE_STATUSES` deliberately spans the shop stages because the rider owns
the delivery leg. Status and rider assignment are genuinely independent in that
window, so decoupling them on release is not a special case.

Implementation notes:
- The **before-`PickedUp` rewind must be added to `ORDER_STATUS_TRANSITIONS`
  explicitly** as a legal edge, so it stays inside the state machine and is testable
  rather than being a bypass.
- A **background sweeper does not exist yet** — the backend has no cron, queue or
  interval worker of any kind. This is new infrastructure, not a handler change.
- Reassignment must clear the Redis active-order marker
  (`clearRiderActiveOrder`) or the departed rider's GPS keeps broadcasting to the
  order room.

## 10. Payment rails — DECIDED

**Cash-first for the pilot. Build the per-order money ledger now, defer the
aggregator choice.**

The ledger records, per order: **owed-to-shop**, **owed-to-platform**,
**owed-to-rider**. Required under every possible rail (aggregator split,
collect-then-payout, or cash reconciliation), so it cannot be wasted work — and it
is the only mechanism by which cash orders ever reconcile.

Deferred deliberately: choosing between Flutterwave / Kopo Kopo / Paystack needs
current Kenyan availability, fee and settlement-timing research that has not been
done. No guessing.

**Immediate companion fix: gate `card` and `mobile_money` at order creation.**
Today choosing M-Pesa produces an order that can never reach `Completed` — it sticks
at `Delivered` forever. Offering a payment method that silently cannot settle is
worse than not offering it.

## 11. Rider payout — DECIDED

**Weekly, batched from the ledger.** Per-job payouts over M-Pesa B2C burn a
transaction fee on every ~100 KES job, which is uneconomic against a 10-15 KES
delivery spread.

## 12. Admin UI — DECIDED

**Admin-gated routes inside `owner-dashboard`. Do not build a fourth app.** The
`/api/admin/*` endpoints already exist and are unconsumed; this needs roughly two
pages, not a new workspace, build pipeline and deploy target.

## 13. Shop onboarding — DECIDED

**Manual.** Self-service signup requires KYC and document verification — a project
in itself, and premature before there is shop demand.

## 14. OTP override — DECIDED, IMPLEMENTED

**Shop owner, not admin**, with an **audit-logged reason** recorded on the order.
The owner is reachable during business hours and is accountable for their own order.
An unlogged override would recreate the hole described in section 8.

`POST /api/orders/:id/otp-override` — `authorize("owner","admin")`, `reason` required
at 10–500 chars, owner must own the order's shop (403 otherwise), 409 if no code has
been issued yet or it is already used. The reason and the acting user id are stored on
`order.deliveryOtp.overriddenBy` / `.overrideReason`.

One bug found while wiring it: `isDeliveryOtpSatisfied` understood overrides but
`verifyDeliveryOtp` — the function the delivery route actually calls — did not, so an
authorised handover was still refused at the door and the hatch was decorative. Fixed,
with three unit tests that fail without the fix (no code supplied, attempts exhausted,
expired code).

The rider app reads `GET /api/config` for `deliveryOtpRequired`, so the handover field
switches between "(optional)" and "(required)" with the server flag rather than
hardcoding an answer that goes stale the moment the flag moves. Input is digits-only and
capped at the code length, because a typo'd 7th character otherwise burned one of the
five allowed attempts.

---

## Open questions

None blocking. Next decisions will surface during implementation.

## 15. Committing the delivery-OTP work — RESOLVED 2026-08-21

Briefly defaulted to "leave it uncommitted" when the question went unanswered (the repo
rule is no commits without an explicit request), then **committed on explicit
instruction** the same day, as a single `feat:` covering the whole gate. The tree was
green at commit time: `npm run test`, 129 passed / 9 files.

The reusable point is the exposure that "don't commit" was quietly accepting:
`apps/rider-app/src/hooks/useServerConfig.ts` was **untracked**, so a `git clean` would
have deleted it outright, and the `verifyDeliveryOtp` override fix existed only in the
working tree. Declining to commit is the right default for *authority* but the riskier
one for *durability* — worth naming out loud next time rather than treating "leave it"
as free.

Note for reviewers: `ActiveJob.tsx` and `useServerConfig.ts` carry **no test coverage**
— the root suite is node-env only, with no jsdom/RTL — so `tsc --noEmit` is the only
automated check on the rider UI half of this change.

## Dependency vulnerabilities — DEFERRED (verified, not assumed)

**4 open (1 high, 3 moderate), none patchable without a major upgrade.** Confirmed
with `npm audit --json`.
  - **`vite` <=6.4.2 (high)** — three advisories: path traversal in optimized-deps
    `.map` handling (GHSA-4w7w-66w2-5vf9), `server.fs.deny` bypass on Windows
    alternate paths (GHSA-fx2h-pf6j-xcff), and `launch-editor` NTLMv2 hash
    disclosure via UNC paths on Windows (GHSA-v6wh-96g9-6wx3). **All three are
    dev-server-only** — they are not present in `vite build` output, so no
    customer is exposed. The NTLM one is real for a Windows dev machine while
    `npm run dev` is running. Fix requires `vite@8` (from ^5.3.1): three app
    configs plus the `@laundrygo/ui` build, and it risks the source-aliasing in
    rule 2. **Deferred** — not a production exposure.
  - **`react-router` / `react-router-dom` 6.0.0–7.17.0 (moderate)** — open redirect
    via backslash in `<Link>` / `useNavigate` (GHSA-wrjc-x8rr-h8h6) and arbitrary
    constructor injection in `deserializeErrors()` during SSR hydration
    (GHSA-337j-9hxr-rhxg). The SSR issue does not apply — these are client-only
    SPAs. **The open redirect does ship to users**, so this is launch-relevant.
    There is **no patched 6.x**: the highest 6.x is 6.30.6, inside the vulnerable
    range, so `npm audit fix` is a no-op here and the only fix is
    react-router-dom 7.18+, a major upgrade of all three apps.
    **Deferred but launch-blocking** — do it as its own task, and note there is no
    jsdom/RTL infrastructure to catch a routing regression.
  - `npm audit fix --force` would pull vite 8 and react-router 7 at once. Do not
    run it as a drive-by.

## Known defects that contradict "real product" (verified in code)

Status as of the money-ledger work. Items marked FIXED were closed in this repo and
are covered by tests; the rest are still open.

1. ~~**No payment provider exists.**~~ **FIXED (mitigated, not solved).** `card` and
   `mobile_money` can no longer be selected: `ENABLED_PAYMENT_METHODS` in
   `packages/shared/src/paymentMethods.ts` is the single source of truth, enforced
   by zod at order creation and used to render the customer's `<select>`. Both
   values remain in the Mongoose/TS enums for historical orders. The underlying
   fact is unchanged — **only cash can settle** — but it is now impossible to
   create an order that can never reach `Completed`.
2. **The delivery OTP is not real.** `apps/rider-app/src/pages/ActiveJob.tsx:174`
   collects a code and sends `proofOtp`;
   `backend/src/routes/rider.routes.ts:105` parses it into a variable and never
   reads it again. No OTP is generated, stored or verified — a rider can mark any
   assigned order Delivered without one. **FIXED (backend) 2026-08-20** — the code
   is now generated at `DeliveryEnRoute`, SHA-256 hashed onto the order
   (`select: false`), verified constant-time server-side, and bounded to 5 attempts.
   Two leaks were found and closed by tests while building it: the hash was being
   returned in the rider's API response (now stripped by a schema-level
   `toJSON`/`toObject` transform) and every code was printed in plaintext by the
   unconfigured-SMS console fallback (now `sensitive: true` → `[redacted]`, with
   masked phone numbers).
   **Enforcement is behind `DELIVERY_OTP_REQUIRED`, default `false`**, because SMS is
   still a `console.log` seam — turning it on before a real provider is wired up
   would make every delivery unmarkable. Flipping that flag is the remaining work,
   plus the rider-app UI and the owner override endpoint (§14).
3. **Proof photos are base64 data URLs stored inline on the order document**
   (`apps/rider-app/src/lib/image.ts`). Its own comment concedes a real deployment
   needs object storage. Mongo's 16MB document cap is the ceiling. **Still open.**
4. ~~**No rate limiting anywhere**~~ — **FIXED.** `backend/src/middleware/rateLimit.ts`
   throttles `POST /api/auth/login` (keyed on IP-subnet + email, so one attacked
   account cannot lock out everyone behind a shared NAT) and `POST /api/auth/register`.
   Other abuse-prone endpoints are still unthrottled.
5. No password reset, no email/phone verification, no refresh tokens. **Still open.**
6. ~~**`npm run test` cannot run**~~ — **FIXED.** `vitest` and
   `mongodb-memory-server` are root devDependencies; the suite runs green
   (83 tests / 6 files at the time of writing).
7. No CI configuration exists. **Still open** — nothing enforces the green suite.
8. **The rider's flat fee was distance-blind.** ~~`RIDER_FEE_PER_JOB = 100`
   hardcoded in the earnings handler~~ — **FIXED**, replaced by per-order
   `pricing.riderPayout`. Orders predating the ledger fall back to the 100 KES flat
   fee, since that is what those riders were actually promised.
9. **The customer was quoted the wrong total.** ~~`ShopDetail.tsx` showed
   "Total Est." as the laundry subtotal only, then the server charged laundry +
   delivery.~~ **FIXED** — the cart now shows a Laundry / Delivery / Total
   breakdown computed with the same shared helpers the server uses.

