import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import { Rider } from "../models/Rider";
import { Order } from "../models/Order";
import { Payment } from "../models/Payment";
import { authenticate, authorize } from "../middleware/auth";
import {
  OrderStatus,
  isValidTransition,
  RIDER_ALLOWED_STATUSES,
  DROPOFF_LEG_STATUSES,
  DELIVERY_OTP_FAILURE_MESSAGES,
} from "@laundrygo/shared";
import {
  emitOrderStatusUpdate,
  setRiderActiveOrder,
  clearRiderActiveOrder,
} from "../socket/socketHandler";
import { notifyOrderStatus, notifyDeliveryOtp } from "../services/notifications";
import { issueDeliveryOtp, verifyDeliveryOtp } from "../services/deliveryOtp";
import { env } from "../config/env";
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
    if (order.status !== OrderStatus.RiderAssigned) {
      res.status(400).json({ success: false, message: "Job already in progress, cannot decline" });
      return;
    }

    // Release the rider and try to hand the order to the next-nearest one.
    order.riderId = undefined;
    order.status = OrderStatus.Accepted;
    order.statusHistory.push({
      status: OrderStatus.Accepted,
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

    // deliveryOtp is select:false on the schema, so it must be asked for explicitly.
    // Selected on the original query rather than re-fetched into a second document:
    // the handler mutates and saves `order` below, and a second instance holding the
    // OTP would be clobbered by that save.
    const order = await Order.findById(req.params.orderId).select("+deliveryOtp");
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

    // ── Delivery OTP gate ────────────────────────────────────────────────────
    // Issued when the delivery leg starts, verified when the rider claims to have
    // handed the laundry over. Delivered is the moment cash is declared collected,
    // so it is the transition that needs evidence behind it. See DECISIONS.md §8.
    if (status === OrderStatus.DeliveryEnRoute) {
      const { code, state } = issueDeliveryOtp();
      // Re-issue on every entry into the leg: a reassigned rider or a resent code
      // must invalidate the previous one.
      order.deliveryOtp = state;
      // The plaintext leaves this function only via the customer's SMS/push. It is
      // never persisted and never returned in the response.
      void notifyDeliveryOtp(order, code);
    }

    if (status === OrderStatus.Delivered) {
      const result = verifyDeliveryOtp(order.deliveryOtp, proofOtp);

      // A failed attempt must be persisted or the attempt limit is decorative.
      if (result.state) order.deliveryOtp = result.state;

      if (!result.ok) {
        if (env.DELIVERY_OTP_REQUIRED) {
          await order.save();
          res.status(403).json({
            success: false,
            message: DELIVERY_OTP_FAILURE_MESSAGES[result.reason],
            data: { otpFailure: result.reason },
          });
          return;
        }
        // Gate switched off (the default until SMS is wired up — see env.ts): the
        // failure is recorded but not enforced, so deliveries stay markable rather
        // than every one becoming stuck.
        console.warn(
          `⚠️  delivery OTP ${result.reason} on order ${order._id} — not enforced ` +
            `because DELIVERY_OTP_REQUIRED is false`
        );
      }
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
    if (status === OrderStatus.PickupEnRoute) {
      await setRiderActiveOrder(rider.userId.toString(), order._id.toString());
    }

    let settledCashOnThisTap = false;
    if (status === OrderStatus.Delivered) {
      // Cash orders settle on delivery.
      if (order.paymentMethod === "cash" && order.paymentStatus === "pending") {
        order.paymentStatus = "paid";
        settledCashOnThisTap = true;
      }
      rider.activeOrderId = null as any;
      await rider.save();
      await clearRiderActiveOrder(rider.userId.toString());
    }

    // Delivered → Completed is gated on settlement, not on the rider's tap: cash
    // closes here, card/mobile-money closes when the provider marks the payment
    // paid. Anything unsettled stays at Delivered.
    if (order.status === OrderStatus.Delivered && order.paymentStatus === "paid") {
      order.status = OrderStatus.Completed;
      order.statusHistory.push({
        status: OrderStatus.Completed,
        changedBy: new mongoose.Types.ObjectId(req.user!.userId),
        timestamp: new Date(),
      });
    }

    await order.save();

    // Cash taken on the doorstep still needs a Payment row, or the money exists in
    // paymentStatus only and /payments/order/:id returns null for a paid order.
    // This used to be written by /payments/cash-confirm, which now (correctly)
    // refuses an order it can see is already settled — so it is recorded here, at
    // the point the cash actually changes hands.
    if (settledCashOnThisTap) {
      await Payment.create({
        orderId: order._id,
        amount: order.price,
        method: order.paymentMethod,
        status: "paid",
      });
    }

    emitOrderStatusUpdate(order._id.toString(), order.status, order.shopId.toString());
    void notifyOrderStatus(order, order.status);

    res.json({ success: true, data: order });
  } catch (err) { next(err); }
});

// ─── GET /api/riders/me/earnings — trip history summary ──────────────────────
router.get("/me/earnings", authenticate, authorize("rider"), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const rider = await Rider.findOne({ userId: req.user!.userId });
    if (!rider) { res.status(404).json({ success: false, message: "Rider profile not found" }); return; }

    const delivered = await Order.find({
      riderId: rider._id,
      status: { $in: [OrderStatus.Delivered, OrderStatus.Completed] },
    })
      .select("price pricing createdAt")
      .sort({ createdAt: -1 });

    // Pay is per-order and distance-based, read from the figure frozen onto the
    // order at creation (order.pricing.riderPayout) rather than recomputed — a later
    // change to the rate table must not alter what an already-delivered job earned.
    //
    // This replaced a flat `RIDER_FEE_PER_JOB = 100`, under which a 15km pickup paid
    // exactly the same as a 1km one. Orders predating the ledger have no `pricing`
    // subdocument, so they fall back to that historical flat fee — which is what
    // those riders were actually told they'd earn.
    const LEGACY_FLAT_FEE_KES = 100;
    const payFor = (o: any): number => o.pricing?.riderPayout ?? LEGACY_FLAT_FEE_KES;

    const totalJobs = delivered.length;
    const totalEarnings = delivered.reduce((sum: number, o: any) => sum + payFor(o), 0);

    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const todayOrders = delivered.filter((o: any) => o.createdAt >= startOfDay);
    const todayEarnings = todayOrders.reduce((sum: number, o: any) => sum + payFor(o), 0);

    res.json({
      success: true,
      data: {
        totalJobs,
        totalEarnings,
        todayJobs: todayOrders.length,
        todayEarnings,
        // Pay varies by distance now, so a single "fee per job" no longer exists.
        // An average is reported instead; clients showing a flat rate must stop.
        avgPerJob: totalJobs > 0 ? Math.round(totalEarnings / totalJobs) : 0,
      },
    });
  } catch (err) { next(err); }
});

export default router;
