import { Server as HttpServer } from "http";
import { Server, Socket } from "socket.io";
import { env } from "../config/env";
import { verifyToken } from "../utils/jwt";
import { Rider } from "../models/Rider";
import { redis } from "../config/redis";
import {
  ServerToClientEvents,
  ClientToServerEvents,
  GeoPoint,
} from "@laundrygo/shared";

let io: Server<ClientToServerEvents, ServerToClientEvents>;

/** Redis key holding the order a rider is currently working, keyed by their *user* id */
const activeOrderKey = (riderUserId: string) => `rider:activeOrder:${riderUserId}`;

export function initSocket(httpServer: HttpServer): Server {
  io = new Server(httpServer, {
    cors: {
      origin: [env.CUSTOMER_APP_URL, env.OWNER_DASHBOARD_URL, env.RIDER_APP_URL],
      methods: ["GET", "POST"],
    },
  });

  // ── Auth middleware for socket connections ──────────────────────────────────
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token as string | undefined;
    if (!token) return next(new Error("Authentication required"));
    try {
      (socket as any).user = verifyToken(token);
      next();
    } catch {
      next(new Error("Invalid token"));
    }
  });

  io.on("connection", (socket: Socket<ClientToServerEvents, ServerToClientEvents>) => {
    const user = (socket as any).user;
    console.log(`🔌  Socket connected: ${user.userId} (${user.role})`);

    // ── Join a room scoped to an order ────────────────────────────────────────
    socket.on("order:join", ({ orderId }) => {
      socket.join(`order:${orderId}`);
    });

    socket.on("order:leave", ({ orderId }) => {
      socket.leave(`order:${orderId}`);
    });

    // ── Owner joins their shop room to receive new-order alerts ───────────────
    socket.on("shop:join", ({ shopId }) => {
      socket.join(`shop:${shopId}`);
    });

    // ── Rider streams live GPS location ───────────────────────────────────────
    socket.on("rider:updateLocation", async ({ location }) => {
      if (user.role !== "rider") return;

      try {
        // 1. Persist to MongoDB
        await Rider.findOneAndUpdate(
          { userId: user.userId },
          { currentLocation: location }
        );

        // 2. Cache in Redis for fast nearest-rider lookups (Phase 3)
        await redis.set(
          `rider:location:${user.userId}`,
          JSON.stringify(location),
          "EX",
          60 // expire after 60s of no update
        );

        // 3. Broadcast to everyone watching this rider's active order
        const orderId = await redis.get(activeOrderKey(user.userId));
        if (orderId) {
          io.to(`order:${orderId}`).emit("rider:locationUpdated", {
            riderId: user.userId,
            location,
          });
        }
      } catch (err) {
        console.error("location update error", err);
      }
    });

    socket.on("disconnect", () => {
      console.log(`🔌  Socket disconnected: ${user.userId}`);
    });
  });

  return io;
}

/**
 * Marks the order a rider is actively working on. The rider's GPS stream is only
 * broadcast to the order room while this key is set, so assignment MUST set it.
 */
export async function setRiderActiveOrder(riderUserId: string, orderId: string): Promise<void> {
  try {
    await redis.set(activeOrderKey(riderUserId), orderId);
  } catch (err) {
    console.error("failed to set rider active order", err);
  }
}

/** Clears the active-order marker once a job is finished or handed back. */
export async function clearRiderActiveOrder(riderUserId: string): Promise<void> {
  try {
    await redis.del(activeOrderKey(riderUserId));
  } catch (err) {
    console.error("failed to clear rider active order", err);
  }
}

/** Exported helper — call this from REST route handlers to push status changes */
export function emitOrderStatusUpdate(
  orderId: string,
  status: string,
  shopId?: string
): void {
  if (!io) return;
  // Notify everyone watching this specific order
  io.to(`order:${orderId}`).emit("order:statusUpdated", { orderId, status: status as any });
  // ...and the shop's dashboard, so its queue re-renders without a refetch
  if (shopId) {
    io.to(`shop:${shopId}`).emit("order:statusUpdated", { orderId, status: status as any });
  }
}

/** Notify shop owner room of a new incoming order */
export function emitNewOrderToShop(shopId: string, order: any): void {
  if (!io) return;
  io.to(`shop:${shopId}`).emit("order:newRequest", { order });
}

/** Notify an order room that a rider has been assigned */
export function emitRiderAssigned(orderId: string, riderId: string): void {
  if (!io) return;
  io.to(`order:${orderId}`).emit("order:riderAssigned", { orderId, riderId });
}

export { io };
