import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import { Rider } from "../models/Rider";
import { Order } from "../models/Order";
import { authenticate, authorize } from "../middleware/auth";
import { OrderStatus, isValidTransition } from "@laundrygo/shared";
import {
  emitOrderStatusUpdate,
  setRiderActiveOrder,
  clearRiderActiveOrder,
} from "../socket/socketHandler";
import { notifyOrderStatus } from "../services/notifications";
import mongoose from "mongoose";

const router = Router();

/** Statuses a rider is permitted to set on their own job. */
const RIDER_ALLOWED_STATUSES: OrderStatus[] = [
  OrderStatus.RIDER_EN_ROUTE_TO_CUSTOMER,
  OrderStatus.RIDER_ARRIVED_AT_CUSTOMER,
  OrderStatus.PICKED_UP,
  OrderStatus.IN_TRANSIT_TO_SHOP,
  OrderStatus.DROPPED_AT_SHOP,
  OrderStatus.RIDER_EN_ROUTE_TO_CUSTOMER_DROPOFF,
  OrderStatus.RIDER_ARRIVED_AT_DROPOFF,
  OrderStatus.DELIVERED,
];

/** Statuses on the shop→customer return leg: proof photos here are delivery proof. */
const DROPOFF_LEG_STATUSES: OrderStatus[] = [
  OrderStatus.RIDER_EN_ROUTE_TO_CUSTOMER_DROPOFF,
  OrderStatus.RIDER_ARRIVED_AT_DROPOFF,
  OrderStatus.DELIVERED,
];

router.get("/me", authenticate, authorize("rider"), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const rider = await Rider.findOne({ userId: req.user!.userId });
    if (!rider) { res.status(404).json({ success: false, message: "Rider profile not found" }); return; }
    res.json({ success: true, data: rider });
  } catch (err) { next(err); }
});

router.patch("/me/availability", authenticate, authorize("rider"), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { isOnline } = z.object({ isOnline: z.boolean() }).parse(req.body);
    const rider = await Rider.findOneAndUpdate({ userId: req.user!.userId }, { isOnline }, { new: true });
    if (!rider) { res.status(404).json({ success: false, message: "Rider profile not found" }); return; }
    res.json({ success: true, data: rider });
  } catch (err) { next(err); }
});

router.patch("/me/location", authenticate, authorize("rider"), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { coordinates } = z.object({ coordinates: z.tuple([z.number(), z.number()]) }).parse(req.body);
    const rider = await Rider.findOneAndUpdate(
      { userId: req.user!.userId },
      { currentLocation: { type: "Point", coordinates } },
      { new: true }
    );
    if (!rider) { res.status(404).json({ success: false, message: "Rider profile not found" }); return; }
    res.json({ success: true, data: rider });
  } catch (err) { next(err); }
});

router.get("/jobs", authenticate, authorize("rider"), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const rider = await Rider.findOne({ userId: req.user!.userId });
    if (!rider) { res.status(404).json({ success: false, message: "Rider profile not found" }); return; }
    const orders = await Order.find({ riderId: rider._id }).sort({ createdAt: -1 }).limit(20)
      .populate("customerId", "name phone").populate("shopId", "name address location");
    res.json({ success: true, data: orders });
  } catch (err) { next(err); }
});

// ─── POST /api/riders/jobs/:orderId/decline — hand the job back ───────────────
router.post("/jobs/:orderId/decline", authenticate, authorize("rider"), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const rider = await Rider.findOne({ userId: req.user!.userId });
    if (!rider) { res.status(404).json({ success: false, message: "Rider profile not found" }); return; }

    const order = await Order.findById(req.params.orderId);
    if (!order) { res.status(404).json({ success: false, message: "Order not found" }); return; }
    if (order.riderId?.toString() !== rider._id.toString()) {
      res.status(403).json({ success: false, message: "Order is not assigned to you" });
      return;
    }
    if (order.status !== OrderStatus.RIDER_ASSIGNED) {
      res.status(400).json({ success: false, message: "Job already in progress, cannot decline" });
      return;
    }

    // Release the rider and try to hand the order to the next-nearest one.
    order.riderId = undefined;
    order.status = OrderStatus.ACCEPTED;
    order.statusHistory.push({
      status: OrderStatus.ACCEPTED,
      changedBy: new mongoose.Types.ObjectId(req.user!.userId),
      timestamp: new Date(),
    });
    await order.save();

    rider.activeOrderId = null as any;
    await rider.save();
    await clearRiderActiveOrder(rider.userId.toString());

    emitOrderStatusUpdate(order._id.toString(), order.status, order.shopId.toString());
    res.json({ success: true, data: order });
  } catch (err) { next(err); }
});

// ─── PATCH /api/riders/jobs/:orderId/status ──────────────────────────────────
router.patch("/jobs/:orderId/status", authenticate, authorize("rider"), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { status, proofPhotoUrl, proofOtp } = z.object({
      status: z.nativeEnum(OrderStatus),
      proofPhotoUrl: z.string().optional(),
      proofOtp: z.string().optional(),
    }).parse(req.body);

    const rider = await Rider.findOne({ userId: req.user!.userId });
    if (!rider) { res.status(404).json({ success: false, message: "Rider profile not found" }); return; }

    const order = await Order.findById(req.params.orderId);
    if (!order) { res.status(404).json({ success: false, message: "Order not found" }); return; }

    // A rider may only touch the job actually assigned to them.
    if (order.riderId?.toString() !== rider._id.toString()) {
      res.status(403).json({ success: false, message: "Order is not assigned to you" });
      return;
    }

    if (!RIDER_ALLOWED_STATUSES.includes(status)) {
      res.status(403).json({ success: false, message: `Riders cannot set status ${status}` });
      return;
    }

    // Respect the shared state machine rather than blindly overwriting status.
    if (!isValidTransition(order.status, status)) {
      res.status(400).json({
        success: false,
        message: `Invalid transition: ${order.status} → ${status}`,
      });
      return;
    }

    order.status = status;
    order.statusHistory.push({
      status,
      changedBy: new mongoose.Types.ObjectId(req.user!.userId),
      timestamp: new Date(),
    });

    // Proof photos belong to the leg they were taken on. Delivery-leg proof was
    // previously appended to pickup.photoUrls, which surfaced the wrong image
    // (or none) as the customer's delivery confirmation.
    if (proofPhotoUrl) {
      if (DROPOFF_LEG_STATUSES.includes(status)) {
        order.dropoff.photoUrls = [...(order.dropoff.photoUrls ?? []), proofPhotoUrl];
      } else {
        order.pickup.photoUrls = [...(order.pickup.photoUrls ?? []), proofPhotoUrl];
      }
    }

    // Starting a leg marks the job active so GPS reaches the customer's map;
    // delivering it frees the rider for the next assignment.
    if (status === OrderStatus.RIDER_EN_ROUTE_TO_CUSTOMER) {
      await setRiderActiveOrder(rider.userId.toString(), order._id.toString());
    }

    if (status === OrderStatus.DELIVERED) {
      // Cash orders settle on delivery.
      if (order.paymentMethod === "cash") order.paymentStatus = "paid";
      rider.activeOrderId = null as any;
      await rider.save();
      await clearRiderActiveOrder(rider.userId.toString());
    }

    await order.save();

    emitOrderStatusUpdate(order._id.toString(), status, order.shopId.toString());
    void notifyOrderStatus(order, status);

    res.json({ success: true, data: order });
  } catch (err) { next(err); }
});

// ─── GET /api/riders/me/earnings — trip history summary ──────────────────────
router.get("/me/earnings", authenticate, authorize("rider"), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const rider = await Rider.findOne({ userId: req.user!.userId });
    if (!rider) { res.status(404).json({ success: false, message: "Rider profile not found" }); return; }

    const delivered = await Order.find({ riderId: rider._id, status: OrderStatus.DELIVERED })
      .select("price createdAt")
      .sort({ createdAt: -1 });

    // Flat per-delivery commission model to start.
    const RIDER_FEE_PER_JOB = 100;
    const totalJobs = delivered.length;
    const totalEarnings = totalJobs * RIDER_FEE_PER_JOB;

    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const todayJobs = delivered.filter((o: any) => o.createdAt >= startOfDay).length;

    res.json({
      success: true,
      data: {
        totalJobs,
        totalEarnings,
        todayJobs,
        todayEarnings: todayJobs * RIDER_FEE_PER_JOB,
        feePerJob: RIDER_FEE_PER_JOB,
      },
    });
  } catch (err) { next(err); }
});

export default router;
