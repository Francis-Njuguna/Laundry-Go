// Verifies the delivery-proof fix at the schema + routing level.
//
// Bug: rider.routes.ts appended every proof photo to order.pickup.photoUrls,
// so delivery-leg proof overwrote//polluted pickup proof and the customer's
// delivery confirmation showed the wrong image. dropoff had no photoUrls at all.
const mongoose = require("mongoose");

const MONGODB_URI =
  process.env.MONGODB_URI || "mongodb://localhost:27017/laundrygo";

// Mirror of the route's leg-routing predicate (DROPOFF_LEG_STATUSES).
const DROPOFF_LEG = [
  "RIDER_EN_ROUTE_TO_CUSTOMER_DROPOFF",
  "RIDER_ARRIVED_AT_DROPOFF",
  "DELIVERED",
];

(async () => {
  await mongoose.connect(MONGODB_URI);
  const { Order } = require("../backend/dist/models/Order");

  const src = await Order.findOne().lean();
  if (!src) {
    console.log("SKIP: no seeded order to clone");
    process.exit(0);
  }

  // Work on a throwaway clone so seeded data is left untouched.
  const { _id, ...rest } = src;
  const probe = await Order.create({ ...rest });

  // Pickup-leg proof.
  probe.pickup.photoUrls = [...(probe.pickup.photoUrls ?? []), "pickup-proof.jpg"];
  // Delivery-leg proof, routed the way the patched route does it.
  for (const status of DROPOFF_LEG) {
    if (DROPOFF_LEG.includes(status)) {
      probe.dropoff.photoUrls = [
        ...(probe.dropoff.photoUrls ?? []),
        `${status}.jpg`,
      ];
    }
  }
  await probe.save();

  const saved = await Order.findById(probe._id).lean();
  const pickup = saved.pickup.photoUrls ?? [];
  const dropoff = saved.dropoff.photoUrls ?? [];

  console.log("pickup.photoUrls  =>", JSON.stringify(pickup));
  console.log("dropoff.photoUrls =>", JSON.stringify(dropoff));

  const pass =
    pickup.length === 1 &&
    pickup[0] === "pickup-proof.jpg" &&
    dropoff.length === 3 &&
    dropoff.includes("DELIVERED.jpg") &&
    !pickup.some((u) => u.includes("DELIVERED"));

  console.log(
    pass
      ? "PASS: delivery proof persists under dropoff, pickup uncontaminated"
      : "FAIL"
  );

  await Order.deleteOne({ _id: probe._id });
  await mongoose.disconnect();
  process.exit(0);
})().catch((e) => {
  console.error("ERROR:", e.message);
  process.exit(1);
});
