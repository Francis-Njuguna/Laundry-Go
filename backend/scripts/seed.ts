/**
 * Seed script — populates fake users, shops, and riders for local testing.
 * Run with:  yarn seed   (from project root)  or
 *            npx ts-node scripts/seed.ts       (from /backend)
 */
import mongoose from "mongoose";
import dotenv from "dotenv";
import path from "path";

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

import { User } from "../src/models/User";
import { Shop } from "../src/models/Shop";
import { Rider } from "../src/models/Rider";

const MONGODB_URI = process.env.MONGODB_URI ?? "mongodb://localhost:27017/laundrygo";

async function seed() {
  await mongoose.connect(MONGODB_URI);
  console.log("✅  Connected to MongoDB");

  // ── Wipe existing seed data ─────────────────────────────────────────────────
  await Promise.all([
    User.deleteMany({}),
    Shop.deleteMany({}),
    Rider.deleteMany({}),
  ]);
  console.log("🗑️   Cleared existing data");

  // ── Users ───────────────────────────────────────────────────────────────────
  const [customer1, customer2, owner1, owner2, riderUser1, riderUser2, admin] =
    await User.insertMany([
      { name: "Alice Kamau",    email: "alice@example.com",  phone: "+254700000001", role: "customer", passwordHash: "Password123" },
      { name: "Bob Mwangi",     email: "bob@example.com",    phone: "+254700000002", role: "customer", passwordHash: "Password123" },
      { name: "Carol Laundry",  email: "carol@example.com",  phone: "+254700000003", role: "owner",    passwordHash: "Password123" },
      { name: "David CleanCo",  email: "david@example.com",  phone: "+254700000004", role: "owner",    passwordHash: "Password123" },
      { name: "Eric Rider",     email: "eric@example.com",   phone: "+254700000005", role: "rider",    passwordHash: "Password123" },
      { name: "Faith Rider",    email: "faith@example.com",  phone: "+254700000006", role: "rider",    passwordHash: "Password123" },
      { name: "Admin LaundryGo",email: "admin@example.com",  phone: "+254700000007", role: "admin",    passwordHash: "Admin1234!" },
    ]);

  // NOTE: insertMany bypasses the pre-save hash hook, so we hash manually here.
  // Write with updateOne rather than save() — save() would re-fire the hook and
  // hash the already-hashed value a second time, breaking login.
  const bcrypt = await import("bcryptjs");
  for (const u of [customer1, customer2, owner1, owner2, riderUser1, riderUser2, admin]) {
    const hashed = await bcrypt.hash(u.passwordHash, 12);
    await User.updateOne({ _id: u._id }, { $set: { passwordHash: hashed } });
  }

  console.log("👤  Users seeded");

  // ── Shops ───────────────────────────────────────────────────────────────────
  const [shop1, shop2] = await Shop.insertMany([
    {
      ownerId: owner1._id,
      name: "Carol's Fresh Wash",
      address: "123 Ngong Road, Nairobi",
      location: { type: "Point", coordinates: [36.7820, -1.2921] },
      services: [
        { name: "wash",      price: 150, estTurnaroundMins: 120 },
        { name: "dry",       price: 100, estTurnaroundMins: 60  },
        { name: "iron",      price: 80,  estTurnaroundMins: 45  },
        { name: "dry-clean", price: 400, estTurnaroundMins: 1440 },
      ],
      hours: { open: "07:00", close: "21:00" },
      rating: 4.5,
      totalReviews: 42,
    },
    {
      ownerId: owner2._id,
      name: "David's CleanCo Express",
      address: "45 Westlands Ave, Nairobi",
      location: { type: "Point", coordinates: [36.8126, -1.2637] },
      services: [
        { name: "wash",  price: 120, estTurnaroundMins: 90 },
        { name: "iron",  price: 70,  estTurnaroundMins: 30 },
      ],
      hours: { open: "08:00", close: "20:00" },
      rating: 4.2,
      totalReviews: 18,
    },
  ]);

  console.log("🏪  Shops seeded");

  // ── Riders ──────────────────────────────────────────────────────────────────
  await Rider.insertMany([
    {
      userId:      riderUser1._id,
      vehicleType: "motorbike",
      isOnline:    true,
      currentLocation: { type: "Point", coordinates: [36.7900, -1.2950] },
    },
    {
      userId:      riderUser2._id,
      vehicleType: "bicycle",
      isOnline:    false,
      currentLocation: { type: "Point", coordinates: [36.8050, -1.2700] },
    },
  ]);

  console.log("🏍️   Riders seeded");

  console.log("\n📋  Seed summary:");
  console.log(`   Customers : alice@example.com, bob@example.com        (pw: Password123)`);
  console.log(`   Owners    : carol@example.com, david@example.com       (pw: Password123)`);
  console.log(`   Riders    : eric@example.com, faith@example.com        (pw: Password123)`);
  console.log(`   Admin     : admin@example.com                          (pw: Admin1234!)`);
  console.log(`   Shops     : "${shop1.name}", "${shop2.name}"`);

  await mongoose.disconnect();
  console.log("\n✅  Seed complete — disconnected from MongoDB");
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
