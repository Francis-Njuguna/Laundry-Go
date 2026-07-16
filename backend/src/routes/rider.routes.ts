import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import { Rider } from "../models/Rider";
import { Order } from "../models/Order";
import { authenticate, authorize } from "../middleware/auth";
import { OrderStatus } from "@laundrygo/shared";
import { emitOrderStatusUpdate } from "../socket/socketHandler";
import mongoose from "mongoose";

const router = Router();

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

router.patch("/jobs/:orderId/status", authenticate, authorize("rider"), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { status } = z.object({ status: z.nativeEnum(OrderStatus) }).parse(req.body);
    const order = await Order.findById(req.params.orderId);
    if (!order) { res.status(404).json({ success: false, message: "Order not found" }); return; }
    order.status = status;
    order.statusHistory.push({ status, changedBy: new mongoose.Types.ObjectId(req.user!.userId), timestamp: new Date() });
    await order.save();
    emitOrderStatusUpdate(order._id.toString(), status);
    res.json({ success: true, data: order });
  } catch (err) { next(err); }
});

export default router;
