// Verifies the mock Redis fallback keeps state across calls.
// Before the singleton fix, the Proxy built a new MockRedis per property
// access, so every set() wrote into a Map the next get() never saw.
// REDIS_URL points at a dead port so the fallback path is the one under test.
const { redis, connectRedis } = require("../backend/dist/config/redis");

(async () => {
  await connectRedis(); // fails against the dead port, flips isMock = true
  await redis.set("singleton:probe", "kept");
  const got = await redis.get("singleton:probe");
  console.log("get after set =>", JSON.stringify(got));
  const delCount = await redis.del("singleton:probe");
  const afterDel = await redis.get("singleton:probe");
  console.log("del =>", delCount, "| get after del =>", JSON.stringify(afterDel));
  console.log(got === "kept" && delCount === 1 && afterDel === null ? "PASS" : "FAIL");
  process.exit(0);
})();
