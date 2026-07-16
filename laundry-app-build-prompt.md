# Build Prompt: "LaundryGo" — Uber-Eats-Style Laundry Marketplace App

Copy everything below into Claude Code (or another Claude agent) to kick off the build.

---

## Prompt to give the agent

You are building **LaundryGo**, a three-sided marketplace app (similar in structure to Uber Eats) that connects **Customers**, **Laundry Shop Owners**, and **Riders**. Build this as a full-stack application with three distinct interfaces sharing one backend and one real-time order/tracking system.

### 1. Actors & Interfaces

**A. Customer App**
- Sign up / log in (phone + OTP or email)
- Browse nearby laundry shops (list + map view), see ratings, pricing, turnaround time
- Place an order: select services (wash, dry, iron, dry-clean), item count/weight, pickup address, pickup time window, special instructions, add photos of items (optional)
- See live order status: Requested → Accepted/Rejected by shop → Rider Assigned → Rider En Route to Pickup → Picked Up → In Transit to Shop → Washing → Drying → Ironing → Ready for Delivery → Rider En Route to Drop-off → Delivered
- Live rider location on a **Google Maps** view with ETA, during both pickup and delivery legs
- Push/SMS notifications on every status change
- In-app chat or call button to rider and to shop
- Payment (card/mobile money/cash on delivery), receipts, order history, re-order
- Ratings & reviews after delivery

**B. Laundry Shop Owner Dashboard**
- Log in, manage shop profile (services offered, pricing, operating hours, capacity)
- Incoming order requests appear in real time with **Accept / Reject** actions and a countdown timer to respond
- On accept: order enters shop queue, owner/staff update garment status (Received, Washing, Drying, Ironing, Ready) which the customer sees live
- Assign/monitor which rider is handling pickup/delivery for each order
- View earnings, order history, analytics (busy hours, popular services)
- Manage staff accounts (optional multi-user per shop)

**C. Rider App**
- Log in, toggle online/offline availability
- Receive pickup/delivery job requests with map preview, accept/decline
- Turn-by-turn navigation (Google Maps) to customer for pickup, then to shop, then back to customer for delivery
- Update job status: Arrived, Picked Up, Dropped at Shop, Picked Up from Shop, Delivered
- Share live GPS location continuously while on an active job (this powers the customer's tracking view)
- Earnings/trip history, proof of pickup/delivery (photo or signature/OTP confirmation)

### 2. Core Shared System

- **Order/Job State Machine** — a single source of truth for order status that all three apps read from and write to, driving what each interface displays.
- **Real-time layer** — use WebSockets (e.g., Socket.io) or a managed real-time DB (e.g., Firebase Realtime DB/Firestore, Supabase Realtime, or Pusher) for: order status pushes, rider location streaming, new-request alerts to shop owners.
- **Google Maps integration**:
  - Maps JavaScript API / Maps SDK for map rendering
  - Directions API for route + ETA
  - Geolocation for rider live position
  - Places/Geocoding API for address search and pickup/drop-off pin accuracy
- **Matching logic** — when a shop accepts an order, the system finds/assigns a nearby available rider (simple nearest-available algorithm to start; can upgrade later).
- **Notifications** — push notifications (FCM/APNs) + optional SMS (e.g., Twilio/Africa's Talking) for key status changes.
- **Payments** — integrate a payment provider (e.g., Stripe, or Africa's Talking/M-Pesa if targeting Kenya) plus a "cash on delivery" option.

### 3. Tech Stack

- **Backend:** Node.js + Express (REST + WebSocket API via Socket.io)
- **Frontend (all three interfaces):** React + Tailwind CSS, as three separate apps (`customer-app`, `owner-dashboard`, `rider-app`) inside an npm/yarn workspaces monorepo, sharing a `/packages/ui` (Tailwind config + shared components) and `/packages/shared` (TypeScript types, the order-status enum). This keeps each app's bundle small and lets you deploy/update one role's app without touching the others. Responsive layouts so the customer and rider apps work well on mobile browsers.
- **Database:** MongoDB (orders, users, shops, transactions, live status) — document model suits the nested, evolving shape of an order (items[], status history[], location) well
- **ODM:** Mongoose (schema validation, middleware/hooks, and TypeScript-friendly models for MongoDB)
- **Auth:** JWT-based, role-based access control (customer / owner / rider / admin)
- **Hosting:** Docker containers (backend + MongoDB + Redis), deployable to any cloud (Render, Railway, AWS, etc.) or MongoDB Atlas for a managed DB
- **Maps:** Google Maps Platform (Maps SDK, Directions, Places, Geocoding APIs)
- **Language:** TypeScript throughout the backend and React frontends for shared types between frontend and backend
- **Real-time location:** Redis still recommended alongside MongoDB for live rider GPS pub/sub and geospatial nearest-rider lookups (MongoDB geospatial queries can also work for this if you'd rather avoid adding Redis)

### 4. Data Model (starting point — MongoDB collections)

```js
// users
{
  _id, role: "customer" | "owner" | "rider" | "admin",
  name, phone, email, passwordHash, createdAt
}

// shops
{
  _id, ownerId, name, address,
  location: { type: "Point", coordinates: [lng, lat] }, // geospatial index
  services: [{ name, price, estTurnaroundMins }],
  hours, rating, createdAt
}

// riders
{
  _id, userId, vehicleType, isOnline,
  currentLocation: { type: "Point", coordinates: [lng, lat] } // geospatial index
}

// orders
{
  _id, customerId, shopId, riderId,
  status, // current state, mirrors the shared state machine
  items: [{ type, qty, notes }],
  pickup: { address, location: { type: "Point", coordinates: [lng, lat] } },
  dropoff: { address, location: { type: "Point", coordinates: [lng, lat] } },
  price, paymentStatus,
  statusHistory: [{ status, changedBy, timestamp }], // embedded, powers the progress timeline
  createdAt, updatedAt
}

// payments
{ _id, orderId, amount, method, status, createdAt }

// reviews
{ _id, orderId, rating, comment, createdAt }
```

Use MongoDB's `2dsphere` geospatial indexes on `shops.location`, `riders.currentLocation`, `orders.pickup.location`, and `orders.dropoff.location` — this is what powers "nearby shops" and "nearest available rider" queries.

### 5. Build Phases (recommend doing this incrementally, not all at once)

1. **Foundation:** Auth (3 roles), DB schema, basic REST API, empty shells for all 3 interfaces
2. **Order flow (no maps yet):** Customer places order → shop sees it → accept/reject → status updates visible to customer → mark as ready → mark as delivered
3. **Rider assignment + Google Maps tracking:** rider app, job assignment, live location streaming, customer-facing live map with ETA
4. **Payments + notifications:** payment integration, push/SMS notifications on status change
5. **Polish:** ratings, chat, analytics dashboard for shop owners, admin panel

### 6. Instructions to the Agent

- Use Node.js + Express + TypeScript for the backend, with Mongoose as the ODM against MongoDB, and Socket.io for the real-time layer. Do not substitute a different backend language/framework or database.
- Use React + Tailwind CSS for all three frontends, structured as an npm/yarn workspaces monorepo. Do not substitute a different UI framework, CSS approach, or a single combined app.
- Start with Phase 1 only. Confirm the schema and folder structure with me before writing code for later phases.
- Use clear separation: `/backend`, `/apps/customer-app`, `/apps/owner-dashboard`, `/apps/rider-app`, `/packages/ui` (shared Tailwind config + components), `/packages/shared` (types/constants used across apps, especially the order status enum).
- Write the order status state machine as a single shared constant/module (TypeScript enum/type) so all three frontends and the backend agree on valid transitions.
- Set up `2dsphere` geospatial indexes on all location fields (shops, riders, order pickup/dropoff) as part of the initial Mongoose schema, not as an afterthought.
- Include a `.env.example` for all required keys (MongoDB connection string, JWT secret, Google Maps API key, payment provider keys).
- Add basic seed data (a few fake shops, riders, customers) via a seed script (e.g. `mongoose` + a `scripts/seed.ts` file) so I can test the flow locally without manual setup.

---

*Tip: paste this whole prompt into Claude Code in a fresh project folder, and go phase by phase — approve Phase 1 before moving to Phase 2, etc. This keeps the build reviewable instead of one giant unmanageable dump of code.*
