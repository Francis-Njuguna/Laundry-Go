import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import mongoose from "mongoose";
import { Order } from "../models/Order";
import { Shop } from "../models/Shop";
import { authenticate, authorize } from "../middleware/auth";
import { OrderStatus, isValidTransition } from "@laundrygo/shared";
import { Rider } from "../models/Rider";
import {
  emitOrderStatusUpdate,
  emitNewOrderToShop,
  emitRiderAssigned,
  setRiderActiveOrder,
  clearRiderActiveOrder,
} from "../socket/socketHandler";
import { notifyOrderStatus } from "../services/notifications";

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
    photoUrls:           z.array(z.string()).optional(),
  }),
  dropoff: z.object({
    address:  z.string(),
    location: GeoPointSchema,
  }),
  paymentMethod: z.enum(["card", "mobile_money", "cash"]).default("cash"),
});

/**
 * Which role is allowed to move an order into a given status.
 * The state machine says *what* transitions are legal; this says *who* may make them.
 */
const STATUS_ACTOR: Record<OrderStatus, Array<"customer" | "owner" | "rider" | "admin">> = {
  [OrderStatus.REQUESTED]:  ["customer"],
  [OrderStatus.ACCEPTED]:   ["owner", "admin"],
  [OrderStatus.REJECTED]:   ["owner", "admin"],
  [OrderStatus.RIDER_ASSIGNED]: ["owner", "admin"],
  [OrderStatus.RIDER_EN_ROUTE_TO_CUSTOMER]: ["rider", "admin"],
  [OrderStatus.RIDER_ARRIVED_AT_CUSTOMER]:  ["rider", "admin"],
  [OrderStatus.PICKED_UP]:          ["rider", "admin"],
  [OrderStatus.IN_TRANSIT_TO_SHOP]: ["rider", "admin"],
  [OrderStatus.DROPPED_AT_SHOP]:    ["rider", "owner", "admin"],
  [OrderStatus.WASHING]:            ["owner", "admin"],
  [OrderStatus.DRYING]:             ["owner", "admin"],
  [OrderStatus.IRONING]:            ["owner", "admin"],
  [OrderStatus.READY_FOR_DELIVERY]: ["owner", "admin"],
  [OrderStatus.RIDER_EN_ROUTE_TO_CUSTOMER_DROPOFF]: ["rider", "admin"],
  [OrderStatus.RIDER_ARRIVED_AT_DROPOFF]:           ["rider", "admin"],
  [OrderStatus.DELIVERED]: ["rider", "admin"],
  [OrderStatus.CANCELLED]: ["customer", "owner", "admin"],
};

/**
 * Confirms the caller is actually a party to this order (its customer, the owner of
 * its shop, or its assigned rider). Without this any logged-in user could drive
 * somebody else's order through the state machine.
 */
async function assertOrderParticipant(
  order: any,
  user: { userId: string; role: string }
): Promise<boolean> {
  if (user.role === "admin") return true;

  if (user.role === "customer") {
    return order.customerId.toString() === user.userId;
  }

  if (user.role === "owner") {
    const shop = await Shop.findOne({ _id: order.shopId, ownerId: user.userId }).select("_id");
    return !!shop;
  }

  if (user.role === "rider") {
    if (!order.riderId) return false;
    const rider = await Rider.findOne({ userId: user.userId }).select("_id");
    return !!rider && order.riderId.toString() === rider._id.toString();
  }

  return false;
}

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
          photoUrls:           body.pickup.photoUrls ?? [],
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

      // Push the request straight to the shop owner's dashboard so their
      // Accept/Reject countdown starts without waiting on a poll.
      const populated = await Order.findById(order._id)
        .populate("customerId", "name phone")
        .populate("shopId", "name address");
      emitNewOrderToShop(body.shopId, populated);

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
        const rider = await Rider.findOne({ userId }).select("_id");
        query = { riderId: rider?._id ?? null };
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

      if (!(await assertOrderParticipant(order, req.user!))) {
        res.status(403).json({ success: false, message: "Not your order" });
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

      if (!(await assertOrderParticipant(order, req.user!))) {
        res.status(403).json({ success: false, message: "Not your order" });
        return;
      }

      if (!STATUS_ACTOR[newStatus].includes(req.user!.role)) {
        res.status(403).json({
          success: false,
          message: `Role '${req.user!.role}' cannot set status ${newStatus}`,
        });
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

      // If transition is to ACCEPTED, find and assign the nearest available rider.
      // order.riderId references the Rider model (not User), per the Order schema.
      let assignedRiderUserId: string | null = null;
      if (newStatus === OrderStatus.ACCEPTED) {
        const shop = await Shop.findById(order.shopId);
        if (shop?.location?.coordinates) {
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
            order.riderId = rider._id as mongoose.Types.ObjectId;
            order.status = OrderStatus.RIDER_ASSIGNED;
            order.statusHistory.push({
              status: OrderStatus.RIDER_ASSIGNED,
              changedBy: new mongoose.Types.ObjectId(req.user!.userId),
              timestamp: new Date(),
            });

            rider.activeOrderId = order._id as mongoose.Types.ObjectId;
            await rider.save();

            assignedRiderUserId = rider.userId.toString();
            // Gate the rider's GPS broadcast on this key — without it the
            // customer's live map never receives location updates.
            await setRiderActiveOrder(assignedRiderUserId, order._id.toString());
          }
        }
      }

      // Terminal states free the rider for the next job.
      if (
        newStatus === OrderStatus.DELIVERED ||
        newStatus === OrderStatus.CANCELLED ||
        newStatus === OrderStatus.REJECTED
      ) {
        if (order.riderId) {
          const rider = await Rider.findById(order.riderId);
          if (rider) {
            rider.activeOrderId = null as any;
            await rider.save();
            await clearRiderActiveOrder(rider.userId.toString());
          }
        }
      }

      await order.save();

      const shopId = order.shopId.toString();
      emitOrderStatusUpdate(order._id.toString(), order.status, shopId);
      if (assignedRiderUserId) {
        emitRiderAssigned(order._id.toString(), assignedRiderUserId);
      }
      void notifyOrderStatus(order, order.status);

      res.json({ success: true, data: order });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
