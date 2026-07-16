import http from "http";
import express, { Router, Request, Response, NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { z } from "zod";
import mongoose from "mongoose";

import { env } from "./config/env";
import { connectDB } from "./config/db";
import { connectRedis } from "./config/redis";
import { initSocket } from "./socket/socketHandler";
import { errorHandler } from "./middleware/errorHandler";
import { authenticate, authorize } from "./middleware/auth";

import authRoutes from "./routes/auth.routes";
import shopRoutes from "./routes/shop.routes";
import orderRoutes from "./routes/order.routes";
import riderRoutes from "./routes/rider.routes";

import { User } from "./models/User";
import { Shop } from "./models/Shop";
import { Order } from "./models/Order";
import { Rider } from "./models/Rider";
import { Payment } from "./models/Payment";
import { Review } from "./models/Review";
import { OrderStatus } from "@laundrygo/shared";

const app = express();
const httpServer = http.createServer(app);

app.use(helmet());
app.use(cors({ origin: [env.CUSTOMER_APP_URL, env.OWNER_DASHBOARD_URL, env.RIDER_APP_URL], credentials: true }));
app.use(express.json());
app.use(morgan(env.NODE_ENV === "production" ? "combined" : "dev"));

app.use("/api/auth",   authRoutes);
app.use("/api/shops",  shopRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/riders", riderRoutes);

// ─── Payments ────────────────────────────────────────────────────────────────
const payRouter = Router();
payRouter.post("/cash-confirm", authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { orderId } = z.object({ orderId: z.string() }).parse(req.body);
    const order = await Order.findById(orderId);
    if (!order) { res.status(404).json({ success: false, message: "Order not found" }); return; }
    order.paymentStatus = "paid";
    await order.save();
    const payment = await Payment.create({ orderId, amount: order.price, method: order.paymentMethod, status: "paid" });
    res.json({ success: true, data: payment });
  } catch (err) { next(err); }
});
payRouter.get("/order/:orderId", authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const payment = await Payment.findOne({ orderId: req.params.orderId });
    res.json({ success: true, data: payment });
  } catch (err) { next(err); }
});
app.use("/api/payments", payRouter);

// ─── Reviews ──────────────────────────────────────────────────────────────────
const reviewRouter = Router();
reviewRouter.post("/", authenticate, authorize("customer"), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = z.object({ orderId: z.string(), rating: z.number().int().min(1).max(5), comment: z.string().optional() }).parse(req.body);
    const order = await Order.findById(body.orderId);
    if (!order) { res.status(404).json({ success: false, message: "Order not found" }); return; }
    if (order.status !== OrderStatus.DELIVERED) { res.status(400).json({ success: false, message: "Can only review delivered orders" }); return; }
    if (order.customerId.toString() !== req.user!.userId) { res.status(403).json({ success: false, message: "Not your order" }); return; }
    const existing = await Review.findOne({ orderId: body.orderId });
    if (existing) { res.status(409).json({ success: false, message: "Already reviewed" }); return; }
    const review = await Review.create({ orderId: body.orderId, customerId: req.user!.userId, shopId: order.shopId, rating: body.rating, comment: body.comment });
    const all = await Review.find({ shopId: order.shopId });
    const avg = all.reduce((s, r) => s + r.rating, 0) / all.length;
    await Shop.findByIdAndUpdate(order.shopId, { rating: Math.round(avg * 10) / 10, totalReviews: all.length });
    res.status(201).json({ success: true, data: review });
  } catch (err) { next(err); }
});
reviewRouter.get("/shop/:shopId", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const reviews = await Review.find({ shopId: req.params.shopId }).sort({ createdAt: -1 }).limit(50).populate("customerId", "name");
    res.json({ success: true, data: reviews });
  } catch (err) { next(err); }
});
app.use("/api/reviews", reviewRouter);

// ─── Admin ────────────────────────────────────────────────────────────────────
const adminRouter = Router();
adminRouter.get("/stats", authenticate, authorize("admin"), async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const [users, shops, orders, riders] = await Promise.all([User.countDocuments(), Shop.countDocuments({ isActive: true }), Order.countDocuments(), Rider.countDocuments({ isOnline: true })]);
    res.json({ success: true, data: { users, shops, orders, onlineRiders: riders } });
  } catch (err) { next(err); }
});
adminRouter.get("/users", authenticate, authorize("admin"), async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const users = await User.find().select("-passwordHash").sort({ createdAt: -1 });
    res.json({ success: true, data: users });
  } catch (err) { next(err); }
});
adminRouter.get("/orders", authenticate, authorize("admin"), async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const orders = await Order.find().sort({ createdAt: -1 }).limit(100).populate("customerId", "name email").populate("shopId", "name");
    res.json({ success: true, data: orders });
  } catch (err) { next(err); }
});
app.use("/api/admin", adminRouter);

app.get("/health", (_req, res) => res.json({ status: "ok" }));
app.use(errorHandler);

async function bootstrap() {
  await connectDB();
  await connectRedis();
  initSocket(httpServer);
  httpServer.listen(env.PORT, () => console.log(`🚀  LaundryGo backend running on http://localhost:${env.PORT}`));
}

bootstrap().catch((err) => { console.error("Failed to start server:", err); process.exit(1); });
