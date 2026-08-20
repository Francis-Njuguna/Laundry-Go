import dotenv from "dotenv";
import path from "path";

// Load .env from project root
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

function required(key: string): string {
  const val = process.env[key];
  if (!val) throw new Error(`Missing required env var: ${key}`);
  return val;
}

function optional(key: string, fallback = ""): string {
  return process.env[key] ?? fallback;
}

export const env = {
  NODE_ENV:       optional("NODE_ENV", "development"),
  PORT:           parseInt(optional("PORT", "4000"), 10),
  MONGODB_URI:    required("MONGODB_URI"),
  REDIS_URL:      optional("REDIS_URL", "redis://localhost:6379"),
  JWT_SECRET:     required("JWT_SECRET"),
  JWT_EXPIRES_IN: optional("JWT_EXPIRES_IN", "7d"),

  /**
   * How far from the shop we will look for a rider to assign. Without a bound the
   * `$near` query happily returns the nearest online rider on the planet, so an
   * order in Nairobi could be handed to somebody in Mombasa.
   */
  RIDER_MAX_ASSIGN_DISTANCE_METERS: parseInt(
    optional("RIDER_MAX_ASSIGN_DISTANCE_METERS", "10000"),
    10
  ),

  CUSTOMER_APP_URL:   optional("CUSTOMER_APP_URL", "http://localhost:5173"),
  OWNER_DASHBOARD_URL: optional("OWNER_DASHBOARD_URL", "http://localhost:5174"),
  RIDER_APP_URL:      optional("RIDER_APP_URL", "http://localhost:5175"),

  STRIPE_SECRET_KEY:   optional("STRIPE_SECRET_KEY"),

  /**
   * Enforce the delivery OTP gate. Defaults **off** because the code is delivered
   * by SMS and services/notifications.ts is still a console.log seam — switching
   * this on before a real SMS provider is wired up would make every delivery
   * unmarkable, since the customer never receives a code to give the rider.
   * See DECISIONS.md section 8.
   */
  DELIVERY_OTP_REQUIRED: optional("DELIVERY_OTP_REQUIRED", "false") === "true",
};
