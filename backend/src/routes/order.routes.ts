import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import mongoose from "mongoose";
import { Order } from "../models/Order";
import { Shop } from "../models/Shop";
import { authenticate, authorize } from "../middleware/auth";
import { OrderStatus, isValidTransition } from "@laundrygo/shared";
import { Rider } from "../models/Rider";
import { emitOrderStatusUpdate } from "../socket/socketHandler";

const router = Router();

// ─── Validation ───────────────────────────────────────────────────────────────
const GeoPointSchema = z.object({
  coordinates: z.tuple([z.number(), z.number()]),
});

const CreateOrderSchema = z.object({
  shopId: z.string(),
  items: z.array(
    z.object({
      type:  z.string(),
      qty:   z.number().int().min(1),
      notes: z.string().optional(),
    })
  ).min(1),
  pickup: z.object({
    address:             z.string(),
    location:            GeoPointSchema,
    windowStart:         z.string().optional(),
    windowEnd:           z.string().optional(),
    specialInstructions: z.string().optional(),
  }),
  dropoff: z.object({
    address:  z.string(),
    location: GeoPointSchema,
  }),
  paymentMethod: z.enum(["card", "mobile_money", "cash"]).default("cash"),
});

// ─── POST /api/orders — customer places order ─────────────────────────────────
router.post(
  "/",
  authenticate,
  authorize("customer"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = CreateOrderSchema.parse(req.body);

      const shop = await Shop.findById(body.shopId);
      if (!shop || !shop.isActive) {
        res.status(404).json({ success: false, message: "Shop not found or inactive" });
        return;
      }

      // Basic price estimation: sum of (item qty × first matching service price) or flat rate
      const estimatedPrice = body.items.reduce((sum, item) => {
        const svc = shop.services.find(
          (s) => s.name.toLowerCase() === item.type.toLowerCase()
        );
        return sum + (svc ? svc.price * item.qty : 0);
      }, 0);

      const order = await Order.create({
        customerId:    req.user!.userId,
        shopId:        body.shopId,
        items:         body.items,
        pickup: {
          address:             body.pickup.address,
          location:            { type: "Point", coordinates: body.pickup.location.coordinates },
          windowStart:         body.pickup.windowStart,
          windowEnd:           body.pickup.windowEnd,
          specialInstructions: body.pickup.specialInstructions,
        },
        dropoff: {
          address:  body.dropoff.address,
          location: { type: "Point", coordinates: body.dropoff.location.coordinates },
        },
        price:         estimatedPrice,
        paymentMethod: body.paymentMethod,
        status:        OrderStatus.REQUESTED,
        statusHistory: [
          { status: OrderStatus.REQUESTED, changedBy: req.user!.userId, timestamp: new Date() },
        ],
      });

      res.status(201).json({ success: true, data: order });
    } catch (err) {
      next(err);
    }
  }
);

// ─── GET /api/orders — list orders (role-scoped) ─────────────────────────────
router.get(
  "/",
  authenticate,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { role, userId } = req.user!;
      let query: mongoose.FilterQuery<typeof Order> = {};

      if (role === "customer") {
        query = { customerId: userId };
      } else if (role === "owner") {
        const shops = await Shop.find({ ownerId: userId }).select("_id");
        query = { shopId: { $in: shops.map((s) => s._id) } };
      } else if (role === "rider") {
        query = { riderId: userId };
      }
      // admin sees all

      const orders = await Order.find(query)
        .sort({ createdAt: -1 })
        .limit(50)
        .populate("customerId", "name phone")
        .populate("shopId", "name address")
        .populate("riderId", "userId vehicleType");

      res.json({ success: true, data: orders });
    } catch (err) {
      next(err);
    }
  }
);

// ─── GET /api/orders/:id ──────────────────────────────────────────────────────
router.get(
  "/:id",
  authenticate,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const order = await Order.findById(req.params.id)
        .populate("customerId", "name phone email")
        .populate("shopId", "name address location services")
        .populate("riderId", "userId vehicleType currentLocation");

      if (!order) {
        res.status(404).json({ success: false, message: "Order not found" });
        return;
      }

      res.json({ success: true, data: order });
    } catch (err) {
      next(err);
    }
  }
);

// ─── PATCH /api/orders/:id/status — advance the state machine ────────────────
router.patch(
  "/:id/status",
  authenticate,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { status: newStatus } = z
        .object({ status: z.nativeEnum(OrderStatus) })
        .parse(req.body);

      const order = await Order.findById(req.params.id);
      if (!order) {
        res.status(404).json({ success: false, message: "Order not found" });
        return;
      }

      if (!isValidTransition(order.status, newStatus)) {
        res.status(400).json({
          success: false,
          message: `Invalid transition: ${order.status} → ${newStatus}`,
        });
        return;
      }

      order.status = newStatus;
      order.statusHistory.push({
        status:    newStatus,
        changedBy: new mongoose.Types.ObjectId(req.user!.userId),
        timestamp: new Date(),
      });

      // If transition is to ACCEPTED, find and assign the nearest available rider
      if (newStatus === OrderStatus.ACCEPTED) {
        const shop = await Shop.findById(order.shopId);
        if (shop && shop.location?.coordinates) {
          const rider = await Rider.findOne({
            isOnline: true,
            activeOrderId: null,
            currentLocation: {
              $near: {
                $geometry: {
                  type: "Point",
                  coordinates: shop.location.coordinates,
                },
              },
            },
          });

          if (rider) {
            order.riderId = rider.userId; // we link it using the rider's user profile ID or rider's model ID
            // Wait, does order.riderId reference Rider or User?
            // Let's check in Order model: riderId: { type: Schema.Types.ObjectId, ref: "Rider", default: null }
            // Let's use rider._id, which is Rider model ID!
            order.riderId = rider._id as mongoose.Types.ObjectId;
            order.status = OrderStatus.RIDER_ASSIGNED;
            order.statusHistory.push({
              status: OrderStatus.RIDER_ASSIGNED,
              changedBy: new mongoose.Types.ObjectId(req.user!.userId),
              timestamp: new Date(),
            });

            rider.activeOrderId = order._id as mongoose.Types.ObjectId;
            await rider.save();
          }
        }
      }

      await order.save();

      // Emit status update directly to sockets
      emitOrderStatusUpdate(order._id.toString(), order.status);

      res.json({ success: true, data: order });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
