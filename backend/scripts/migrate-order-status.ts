/**
 * One-off data migration for the Phase 2 status rename.
 *
 * Rewrites `orders.status` and every `orders.statusHistory[].status` from the
 * legacy SCREAMING_SNAKE values onto the spec names, using the mapping in
 * @laundrygo/shared/deprecated-order-status.
 *
 * This has to run before the app is deployed: the Order schema enum-validates
 * both fields against the new names, so any unmigrated document fails on its
 * next save.
 *
 * Usage (from /backend):
 *   npx ts-node scripts/migrate-order-status.ts --dry-run
 *   npx ts-node scripts/migrate-order-status.ts
 *
 * Idempotent — already-migrated values pass through untouched, so re-running is
 * safe and reports zero changes.
 */
import mongoose from "mongoose";
import dotenv from "dotenv";
import path from "path";
import {
  LEGACY_ORDER_STATUSES,
  toSpecStatus,
  type LegacyOrderStatus,
} from "@laundrygo/shared";

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const MONGODB_URI = process.env.MONGODB_URI ?? "mongodb://localhost:27017/laundrygo";

/** Shape we touch. Read through the driver, not the model, so schema validation
 *  cannot reject the very documents we are here to fix. */
interface RawOrder {
  _id: mongoose.Types.ObjectId;
  status?: string;
  statusHistory?: Array<{ status?: string }>;
}

export interface MigrationResult {
  scanned: number;
  ordersUpdated: number;
  statusFieldsChanged: number;
  historyEntriesChanged: number;
  /** Values found that map to nothing — these block the migration. */
  unmappable: string[];
}

/**
 * Runs the migration against an open connection.
 *
 * Exported so the Vitest suite can drive it against mongodb-memory-server
 * rather than shelling out.
 */
export async function migrateOrderStatuses(
  db: mongoose.mongo.Db,
  options: { dryRun?: boolean } = {}
): Promise<MigrationResult> {
  const dryRun = options.dryRun ?? false;
  const collection = db.collection<RawOrder>("orders");

  const result: MigrationResult = {
    scanned: 0,
    ordersUpdated: 0,
    statusFieldsChanged: 0,
    historyEntriesChanged: 0,
    unmappable: [],
  };

  // Only documents that still carry at least one legacy value anywhere. Keeps a
  // re-run cheap and makes "0 orders updated" the natural idempotent outcome.
  const legacyFilter = {
    $or: [
      { status: { $in: LEGACY_ORDER_STATUSES } },
      { "statusHistory.status": { $in: LEGACY_ORDER_STATUSES } },
    ],
  };

  const cursor = collection.find(legacyFilter);
  const writes: mongoose.mongo.AnyBulkWriteOperation<RawOrder>[] = [];

  for await (const order of cursor) {
    result.scanned += 1;

    const update: Record<string, unknown> = {};

    if (order.status !== undefined) {
      const mapped = toSpecStatus(order.status);
      if (mapped === null) {
        result.unmappable.push(order.status);
      } else if (mapped !== order.status) {
        update["status"] = mapped;
        result.statusFieldsChanged += 1;
      }
    }

    // Rewrite history positionally so entries that are already migrated keep
    // their original timestamps and changedBy rather than being rebuilt.
    (order.statusHistory ?? []).forEach((entry, index) => {
      if (entry.status === undefined) return;
      const mapped = toSpecStatus(entry.status);
      if (mapped === null) {
        result.unmappable.push(entry.status);
        return;
      }
      if (mapped !== entry.status) {
        update[`statusHistory.${index}.status`] = mapped;
        result.historyEntriesChanged += 1;
      }
    });

    if (Object.keys(update).length > 0) {
      result.ordersUpdated += 1;
      writes.push({ updateOne: { filter: { _id: order._id }, update: { $set: update } } });
    }
  }

  if (result.unmappable.length > 0) {
    const distinct = [...new Set(result.unmappable)].join(", ");
    throw new Error(
      `Refusing to migrate: found status values with no mapping — ${distinct}. ` +
        `Add them to LegacyToSpecStatus or clean them up first.`
    );
  }

  if (!dryRun && writes.length > 0) {
    await collection.bulkWrite(writes, { ordered: false });
  }

  return result;
}

/**
 * Post-run gate. Fails loudly if any legacy value survived, which is one of the
 * four preconditions for deleting the compatibility layer.
 */
export async function assertNoLegacyStatusesRemain(db: mongoose.mongo.Db): Promise<void> {
  const remaining = await db.collection("orders").countDocuments({
    $or: [
      { status: { $in: LEGACY_ORDER_STATUSES } },
      { "statusHistory.status": { $in: LEGACY_ORDER_STATUSES } },
    ],
  });

  if (remaining > 0) {
    throw new Error(
      `Migration incomplete: ${remaining} order(s) still hold legacy status values.`
    );
  }
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");

  await mongoose.connect(MONGODB_URI);
  const db = mongoose.connection.db;
  if (!db) throw new Error("No database handle after connecting");

  console.log(`🔁  Migrating order statuses${dryRun ? " (dry run — nothing will be written)" : ""}`);

  try {
    const result = await migrateOrderStatuses(db, { dryRun });

    console.log(`   scanned:                ${result.scanned}`);
    console.log(`   orders updated:         ${result.ordersUpdated}`);
    console.log(`   status fields changed:  ${result.statusFieldsChanged}`);
    console.log(`   history entries changed:${result.historyEntriesChanged}`);

    if (dryRun) {
      console.log("✅  Dry run complete — re-run without --dry-run to apply.");
      return;
    }

    await assertNoLegacyStatusesRemain(db);
    console.log("✅  Migration complete — no legacy status values remain.");
  } finally {
    await mongoose.disconnect();
  }
}

// Only run when invoked directly, so the test suite can import the functions.
if (require.main === module) {
  main().catch((err: unknown) => {
    console.error("❌  Migration failed:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}

export type { LegacyOrderStatus };
