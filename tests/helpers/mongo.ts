/**
 * In-memory MongoDB for the integration suites.
 *
 * One mongod per test file (vitest runs files serially — see fileParallelism in
 * vitest.config.ts), torn down in afterAll so no state leaks between files.
 */
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

let server: MongoMemoryServer | null = null;

export async function connectMemoryMongo(): Promise<typeof mongoose> {
  server = await MongoMemoryServer.create();
  return mongoose.connect(server.getUri("laundrygo-test"));
}

export async function disconnectMemoryMongo(): Promise<void> {
  await mongoose.disconnect();
  if (server) {
    await server.stop();
    server = null;
  }
}

/** Wipes every collection between tests without paying to reboot mongod. */
export async function clearCollections(): Promise<void> {
  const db = mongoose.connection.db;
  if (!db) return;
  const collections = await db.collections();
  await Promise.all(collections.map((c) => c.deleteMany({})));
}

/** The raw driver handle, which the migration operates on. */
export function rawDb(): mongoose.mongo.Db {
  const db = mongoose.connection.db;
  if (!db) throw new Error("Not connected to MongoDB");
  return db;
}
