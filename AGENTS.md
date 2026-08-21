# LaundryGo — Agent Context

Shared repo context for any AI agent working here. Read this before touching code.
Domain-specific procedures live in Hermes skills: `laundrygo-frontend`,
`laundrygo-backend`, `laundrygo-tests`, `laundrygo-deployment`.

## What this is

A laundry pickup-and-delivery platform: customers book, shop owners accept and run
the wash cycle, riders do the pickup and delivery legs. Kenya-facing (KES prices,
M-Pesa/Africa's Talking in the env, Nairobi/Mombasa in code comments).

## Layout

npm workspaces monorepo. There is no yarn.lock — use `npm`, never yarn.

```
apps/customer-app       Vite + React, port 5173
apps/owner-dashboard    Vite + React, port 5174
apps/rider-app          Vite + React, port 5175
packages/shared         @laundrygo/shared  — order state machine + types (NO deps)
packages/ui             @laundrygo/ui      — components + OpenStreetMap maps
backend                 Express + Mongoose + Redis + socket.io, port 4000
tests                   root vitest suite (node env only)
```

Root scripts: `dev:backend`, `dev:customer`, `dev:owner`, `dev:rider`, `seed`,
`build:all`, `test`, `test:watch`.

## Rules that are easy to get wrong

1. **`@laundrygo/shared` is the single source of truth for order status.** Never
   redefine a status string, transition, or role-permission list in an app or in
   the backend. Import from `@laundrygo/shared`. Both the server's 403 rules and
   the buttons the UI renders read the same exported lists on purpose so they
   cannot drift.

2. **Two resolution modes for the shared packages, and they differ.**
   - Vite apps and vitest alias `@laundrygo/shared` / `@laundrygo/ui` straight at
     the TypeScript **source** (`packages/*/src/index.ts`) — no prebuild needed.
   - The backend consumes the **compiled CommonJS build**. That's why
     `backend`'s `predev`/`prebuild`/`preseed` all run
     `npm run build --workspace @laundrygo/shared` first.
   If you add a file to `packages/shared/src`, export it from
   `packages/shared/src/index.ts` or the backend won't see it.

3. **Docker builds run from the repo root, not `backend/`.** The backend imports a
   workspace sibling, so the build context must span `packages/` too:
   `docker build -f backend/Dockerfile .`

4. **Env lives only at the monorepo root.** One `.env` at the root, no per-app env
   files — each `vite.config.ts` sets `envDir` to `../..`. Frontend vars must be
   prefixed `VITE_`. `.env.example` is the reference; never commit `.env`.

5. **Maps are keyless.** Leaflet tiles + Nominatim geocoding + OSRM routing, all
   browser-side. There is no maps config on the backend and no API key anywhere.
   The public Nominatim/OSRM instances are rate-limited and not for production —
   `VITE_NOMINATIM_URL` / `VITE_OSRM_URL` exist to repoint at self-hosted ones.

6. **`packages/shared/src/deprecated-order-status.ts` is a temporary shim** for
   legacy SCREAMING_SNAKE status values. It is re-exported from the package index
   and gets deleted once the migration has run everywhere. Don't build new code on
   it.

7. **All money lives in `packages/shared/src/pricing.ts`.** Commission tiers,
   delivery fee, rider pay and the distance calculation are exported from there and
   must not be redefined in an app or in the backend — the same reason order status
   is centralised. `computeOrderPricing` produces the whole breakdown; the server
   calls it at order creation and freezes the result onto `order.pricing`.
   - `order.price` is **the amount the customer owes (laundry + delivery)** — it is
     what the rider collects and what `/api/payments/cash-confirm` checks against.
     `order.pricing.laundry` holds the laundry subtotal.
   - Figures on an existing order are **immutable**. Rates are read once at creation
     so a later tier change never re-rates completed work. Never recompute pay or
     commission for a past order — read `order.pricing`.
   - **Distance is server-derived** (haversine × `ROAD_CIRCUITY_FACTOR`) from the two
     GeoJSON points, never taken from the request body: a client-supplied distance
     could be forged to dodge the fee. Coordinates are `[lng, lat]`; swapping them
     yields a plausible-looking wrong answer near the equator.
   - Orders created before the ledger have **no `pricing` subdocument** — it is
     optional, so read it defensively (`order.pricing?.riderPayout ?? 100`).

8. **The delivery OTP is a secret; treat it like one.** Policy constants live in
   `packages/shared/src/deliveryOtp.ts`, the server logic in
   `backend/src/services/deliveryOtp.ts`. Three rules, each one already broken once
   and caught by a test:
   - **Only the hash is ever stored.** The plaintext exists just long enough to be
     sent. `order.deliveryOtp` is `select: false`, so a route that needs it must ask
     with `.select("+deliveryOtp")`.
   - **It must never leave the server.** A schema-level `toJSON`/`toObject` transform
     on `Order` strips the field, because the route that verifies a code holds a
     document containing the hash and passing that to `res.json()` leaked it to the
     rider app — the very party the gate constrains. Don't bypass the transform
     (`.lean()` does; that's why tests use it and handlers must not).
   - **It must never be logged.** `sendSms`/`sendPush` take a `sensitive` flag that
     replaces the body with `[redacted]`; the unconfigured-provider fallback logs the
     whole message otherwise, which printed every code in plaintext.
   Enforcement is gated on `env.DELIVERY_OTP_REQUIRED`, **default false** while SMS is
   a `console.log` stub — a failed check is logged but not enforced when it is off. A
   wrong attempt is always persisted either way, so the audit trail and the lockout
   counter stay honest.

## Order lifecycle (the spine of the app)

`Requested → Accepted → RiderAssigned → PickupEnRoute → ArrivedPickup → PickedUp
→ AtLaundry → Washing → Drying → Ironing → ReadyForDelivery → DeliveryEnRoute
→ Delivered → Completed`, plus terminal `Cancelled` / `Rejected`.

Two invariants worth knowing before editing order code:
- `Delivered → Completed` is a **settlement** transition, not a tap. It fires from
  whichever happens second: the rider confirming, or the payment reaching `paid`
  (see the `/api/payments/cash-confirm` handler in `backend/src/index.ts`).
- The state machine says *what* moves are legal (`ORDER_STATUS_TRANSITIONS`);
  `STATUS_ACTOR` in `backend/src/routes/order.routes.ts` says *who* may make them.
  Both checks must pass.

## Conventions

- TypeScript strict everywhere. Backend validates every request body with `zod`.
- API responses are uniformly `{ success: boolean, data? , message? }`.
- Frontends call `/api` through the Vite dev proxy (→ `localhost:4000`), with the
  JWT read from `localStorage` key `lg_token` by an axios interceptor.
- Comments in this repo explain *why*, often citing the bug the code prevents.
  Match that: skip narration of what the line obviously does.
- Commit style: Conventional Commits (`feat:`, `fix:`, ...) per the latest commit.
- Do not commit, push, or rewrite history unless explicitly asked.

## Testing

`npm run test` runs the root vitest suite (node env only). `vitest` and
`mongodb-memory-server` are root devDependencies; integration tests spin up an
in-memory mongod, which downloads a binary on first run and can time out on a cold
cache — re-run once and it will be cached.
