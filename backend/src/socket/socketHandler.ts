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
        const activeOrderKey = `rider:activeOrder:${user.userId}`;
        const orderId = await redis.get(activeOrderKey);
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

/** Exported helper — call this from REST route handlers to push status changes */
export function emitOrderStatusUpdate(
  orderId: string,
  status: string,
  shopId?: string
): void {
  if (!io) return;
  // Notify everyone watching this specific order
  io.to(`order:${orderId}`).emit("order:statusUpdated", { orderId, status: status as any });
}

/** Notify shop owner room of a new incoming order */
export function emitNewOrderToShop(shopId: string, order: any): void {
  if (!io) return;
  io.to(`shop:${shopId}`).emit("order:newRequest", { order });
}

export { io };
