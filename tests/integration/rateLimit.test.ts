/**
 * The auth rate limiters, exercised against a real Express app.
 *
 * Guards a real defect: there was no throttling anywhere on the API, so
 * POST /api/auth/login accepted unlimited password guesses against a known email.
 *
 * These tests mount only the limiter — no database, no bcrypt — so they stay fast
 * and prove the middleware itself blocks, rather than trusting that adding it to a
 * route was enough. A limiter that silently no-ops looks identical to a working one
 * until someone is actually attacked.
 */
import { describe, it, expect } from "vitest";
import express from "express";
import type { RequestHandler } from "express";
import { loginLimiter, registerLimiter } from "../../backend/src/middleware/rateLimit";

// Limits mirrored from the middleware. Kept as constants so a deliberate change
// there fails loudly here rather than silently weakening the tests.
const LOGIN_LIMIT = 10;
const REGISTER_LIMIT = 20;

/**
 * Counters live in the limiter's in-process store for the whole window, and the
 * store cannot be reset between tests (a dynamic-import cache-bust does NOT create a
 * fresh instance — that was tried, and attempts leaked between tests, making them
 * order-dependent). Since loginLimiter keys on `${ip}:${email}`, giving each test a
 * unique email is what actually guarantees a clean bucket.
 */
let emailCounter = 0;
const uniqueEmail = () => `victim${emailCounter++}@example.com`;

/** Minimal app that always "fails" login, which is what an attacker's guesses do. */
function appWithLimiter(limiter: RequestHandler, status = 401) {
  const app = express();
  // Deliberately NOT setting `trust proxy` — the real backend doesn't either
  // (backend/src/index.ts), so req.ip is the unspoofable socket address. Enabling it
  // permissively here would let a client forge X-Forwarded-For and walk past the
  // limiter, and express-rate-limit rightly warns about it.
  app.use(express.json());
  app.post("/login", limiter, (_req, res) => {
    res.status(status).json({ success: false, message: "Invalid credentials" });
  });
  return app;
}

/** Fires a request without needing supertest as a dependency. */
async function post(
  app: express.Express,
  body: Record<string, unknown>
): Promise<{ status: number; body: any }> {
  const server = app.listen(0);
  try {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const res = await fetch(`http://127.0.0.1:${port}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  } finally {
    server.close();
  }
}

describe("loginLimiter", () => {
  it("allows the first attempt through to the handler", async () => {
    const app = appWithLimiter(loginLimiter);
    const res = await post(app, { email: uniqueEmail(), password: "guess" });
    expect(res.status).toBe(401); // reached the handler, not blocked
  });

  it("blocks with 429 once the failure limit is exceeded", async () => {
    const app = appWithLimiter(loginLimiter);
    const email = uniqueEmail();

    const statuses: number[] = [];
    for (let i = 0; i < LOGIN_LIMIT + 3; i++) {
      const res = await post(app, { email, password: `guess${i}` });
      statuses.push(res.status);
    }

    // Exactly `limit` attempts reach the handler...
    expect(statuses.filter((s) => s === 401)).toHaveLength(LOGIN_LIMIT);
    // ...and every attempt after that is refused by the limiter.
    expect(statuses.filter((s) => s === 429)).toHaveLength(3);
    // The block must not lift on its own within the window.
    expect(statuses.at(-1)).toBe(429);
  });

  it("returns the API's standard error envelope when it blocks", async () => {
    const app = appWithLimiter(loginLimiter);
    const email = uniqueEmail();
    for (let i = 0; i <= LOGIN_LIMIT; i++) {
      await post(app, { email, password: "x" });
    }
    const blocked = await post(app, { email, password: "x" });

    expect(blocked.status).toBe(429);
    // Uniform { success, message } shape — clients already parse this.
    expect(blocked.body).toMatchObject({ success: false });
    expect(typeof blocked.body.message).toBe("string");
  });

  it("keys on the targeted account, not the IP alone", async () => {
    // Shared NAT and mobile carrier egress put many legitimate Kenyan users behind
    // one address. An IP-only limit would lock all of them out because one person
    // was attacked or fat-fingered a password. Both requests here come from the same
    // socket (127.0.0.1), which isolates the email half of the key.
    const app = appWithLimiter(loginLimiter);
    const victimEmail = uniqueEmail();
    const bystanderEmail = uniqueEmail();

    for (let i = 0; i <= LOGIN_LIMIT; i++) {
      await post(app, { email: victimEmail, password: "x" });
    }
    const victim = await post(app, { email: victimEmail, password: "x" });
    const bystander = await post(app, { email: bystanderEmail, password: "x" });

    expect(victim.status).toBe(429);      // the attacked account is protected
    expect(bystander.status).toBe(401);   // a different user on the same IP is not punished
  });
});

describe("registerLimiter", () => {
  // Keyed on IP only (the library default), and every request here originates from
  // 127.0.0.1, so this must be the sole test touching this limiter — there is no way
  // to vary the source address without `trust proxy`, which production doesn't set.
  it("bounds bulk account creation per IP", async () => {
    const app = appWithLimiter(registerLimiter, 201);

    const statuses: number[] = [];
    for (let i = 0; i < REGISTER_LIMIT + 3; i++) {
      const res = await post(app, { email: `bot${i}@example.com` });
      statuses.push(res.status);
    }

    expect(statuses.filter((s) => s === 201)).toHaveLength(REGISTER_LIMIT);
    expect(statuses.filter((s) => s === 429)).toHaveLength(3);
  });
});
