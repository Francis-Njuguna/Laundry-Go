import Redis from "ioredis";
import { env } from "./env";

class MockRedis {
  private store = new Map<string, string>();
  
  async get(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }
  
  async set(key: string, value: string, mode?: string, duration?: number): Promise<string> {
    this.store.set(key, value);
    if (mode === "EX" && duration) {
      setTimeout(() => {
        this.store.delete(key);
      }, duration * 1000);
    }
    return "OK";
  }
  
  async del(key: string): Promise<number> {
    const deleted = this.store.delete(key);
    return deleted ? 1 : 0;
  }
}

let redisClient: any;
let isMock = false;

try {
  redisClient = new Redis(env.REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    connectTimeout: 2000,
  });
  
  redisClient.on("error", (err: any) => {
    console.warn("⚠️  Redis offline or error. Falling back to in-memory store.");
    isMock = true;
  });
} catch (err) {
  console.warn("⚠️  Could not create Redis client. Falling back to in-memory store.");
  isMock = true;
  redisClient = new MockRedis();
}

export const redis = new Proxy({}, {
  get(target, prop) {
    if (isMock || !redisClient) {
      const mock = new MockRedis() as any;
      return mock[prop]?.bind(mock);
    }
    // Return real redis client property
    const val = redisClient[prop];
    return typeof val === "function" ? val.bind(redisClient) : val;
  }
}) as any;

export async function connectRedis(): Promise<void> {
  try {
    await redisClient.connect();
    console.log("✅  Redis connected");
  } catch (err) {
    console.warn("⚠️  Redis connection failed. Running with in-memory fallback.");
    isMock = true;
  }
}

