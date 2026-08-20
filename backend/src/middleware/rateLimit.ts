/**
 * Rate limiters for endpoints that are attractive to abuse.
 *
 * Before this existed there was no throttling anywhere on the API, so
 * POST /api/auth/login accepted unlimited password guesses against a known email
 * at whatever rate a script could manage. bcrypt makes each attempt costly for the
 * server but does nothing to bound the number of attempts.
 *
 * Counters are in-process (the default memory store). That is correct for a single
 * backend container, which is what docker-compose runs today. Scaling to more than
 * one instance means each replica keeps its own count and the effective limit
 * multiplies by the replica count — at that point switch to the Redis store, since
 * ioredis is already a dependency and `redis` is exported from ../config/redis.
 *
 * DEPLOYMENT PITFALL: these limiters key on `req.ip`, and the app deliberately does
 * not set `trust proxy`. If you put nginx/Traefik/a load balancer in front of the
 * backend, every request will appear to come from the proxy's address and all users
 * will share one bucket — locking each other out. The fix is to set
 * `app.set("trust proxy", <number of proxies>)` (a count, never `true`, which lets a
 * client forge X-Forwarded-For and bypass the limit entirely).
 */
import rateLimit, { ipKeyGenerator } from "express-rate-limit";

/**
 * Login and any other credential-checking endpoint.
 *
 * Deliberately keyed on email + IP rather than IP alone: shared NAT / mobile
 * carrier egress means many legitimate Kenyan users appear behind one address, and
 * an IP-only limit would lock all of them out because one person fat-fingered a
 * password. Keying on the account being targeted bounds credential stuffing without
 * that collateral damage.
 *
 * `skipSuccessfulRequests` means normal use never accumulates: only failed attempts
 * count toward the limit.
 */
export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => {
    const email = typeof req.body?.email === "string" ? req.body.email.toLowerCase() : "";
    // ipKeyGenerator collapses IPv6 to its /64 subnet. Keying on the raw address
    // would hand every device in that subnet its own bucket, so an attacker with a
    // normal IPv6 allocation could rotate addresses and never hit the limit.
    return `${ipKeyGenerator(req.ip ?? "")}:${email}`;
  },
  message: {
    success: false,
    message: "Too many sign-in attempts. Please wait a few minutes and try again.",
  },
});

/**
 * Registration. Bounded per IP to stop bulk fake-account creation; the ceiling is
 * generous enough that a genuine user retrying a validation error is unaffected.
 */
export const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many accounts created from this network. Please try again later.",
  },
});

/**
 * General API ceiling — a backstop against scraping and accidental client retry
 * storms, set high enough that ordinary app usage (which polls orders and streams
 * rider GPS) never reaches it.
 */
export const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 300,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many requests. Please slow down.",
  },
});
