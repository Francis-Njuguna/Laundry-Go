import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import mongoose from "mongoose";
import { Order } from "../models/Order";
import { Shop } from "../models/Shop";
import { authenticate, authorize } from "../middleware/auth";
import {
  OrderStatus,
  isValidTransition,
  ORDER_ACCEPT_WINDOW_SECONDS,
  isPaymentMethodEnabled,
  billableDistanceKm,
  computeOrderPricing,
} from "@laundrygo/shared";
import { env } from "../config/env";
import { Rider } from "../models/Rider";
import { assertOrderParticipant } from "../services/orderAccess";
import { overrideDeliveryOtp } from "../services/deliveryOtp";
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
  // Only methods that can actually settle are accepted. The schema-level enum still
  // recognises card/mobile_money for historical orders, but offering them today
  // creates an order that can never reach Completed — nothing can mark a card or
  // mobile-money payment paid. See DECISIONS.md section 10.
  paymentMethod: z
    .enum(["card", "mobile_money", "cash"])
    .default("cash")
    .refine(isPaymentMethodEnabled, {
      message:
        "That payment method is not available yet. Please choose cash on delivery.",
    }),
});

/**
 * Which role is allowed to move an order into a given status.
 * The state machine says *what* transitions are legal; this says *who* may make them.
 *
 * The two rider-controlled legs that used to exist as separate states
 * (IN_TRANSIT_TO_SHOP, RIDER_ARRIVED_AT_DROPOFF) are gone; riders now land
 * AtLaundry / Delivered in the same move that took the leg's proof.
 */
const STATUS_ACTOR: Record<OrderStatus, Array<"customer" | "owner" | "rider" | "admin">> = {
  [OrderStatus.Requested]: ["customer"],
  [OrderStatus.Accepted]: ["owner", "admin"],
  [OrderStatus.Rejected]: ["owner", "admin"],
  [OrderStatus.RiderAssigned]: ["owner", "admin"],
  [OrderStatus.PickupEnRoute]: ["rider", "admin"],
  [OrderStatus.ArrivedPickup]: ["rider", "admin"],
  [OrderStatus.PickedUp]: ["rider", "admin"],
  [OrderStatus.AtLaundry]: ["rider", "owner", "admin"],
  [OrderStatus.Washing]: ["owner", "admin"],
  [OrderStatus.Drying]: ["owner", "admin"],
  [OrderStatus.Ironing]: ["owner", "admin"],
  [OrderStatus.ReadyForDelivery]: ["owner", "admin"],
  [OrderStatus.DeliveryEnRoute]: ["rider", "admin"],
  [OrderStatus.Delivered]: ["rider", "admin"],
  [OrderStatus.Completed]: ["admin"],
  [OrderStatus.Cancelled]: ["customer", "owner", "admin"],
};

/**
 * Whether a request has sat unanswered past the shop's accept window.
 *
 * Exported so the sweep and the route agree on the deadline by construction
 * rather than by two copies of the same arithmetic.
 */
export function isAcceptWindowExpired(createdAt: Date, now: Date = new Date()): boolean {
  return now.getTime() - createdAt.getTime() > ORDER_ACCEPT_WINDOW_SECONDS * 1000;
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

      // Laundry subtotal: sum of (item qty × first matching service price).
      const laundryPrice = body.items.reduce((sum, item) => {
        const svc = shop.services.find(
          (s) => s.name.toLowerCase() === item.type.toLowerCase()
        );
        return sum + (svc ? svc.price * item.qty : 0);
      }, 0);

      // The commission tier is a function of the shop's lifetime completed orders,
      // and the resulting rate is frozen onto this order. Crossing a tier boundary
      // later must not re-rate work already done, so this count is read once here
      // and never recomputed for this order.
      const shopCompletedOrderCount = await Order.countDocuments({
        shopId: body.shopId,
        status: OrderStatus.Completed,
      });

      // Distance is derived server-side from the two GeoJSON points rather than
      // taken from the request: the delivery fee is money, and a client-supplied
      // distance could be forged to 0.
      const distanceKm = billableDistanceKm(
        body.pickup.location.coordinates,
        body.dropoff.location.coordinates
      );

      const { total, ...ledger } = computeOrderPricing({
        laundryPrice,
        distanceKm,
        shopCompletedOrderCount,
      });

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
        // `price` is what the customer owes and the rider collects; `pricing` is the
        // frozen breakdown of how that total splits. `total` is destructured out
        // above rather than stored twice.
        price:         total,
        pricing:       ledger,
        paymentMethod: body.paymentMethod,
        status:        OrderStatus.Requested,
        statusHistory: [
          { status: OrderStatus.Requested, changedBy: req.user!.userId, timestamp: new Date() },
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

      // The owner dashboard shows an accept countdown, but until now nothing
      // enforced it server-side — an owner could accept an hour-old request that
      // the customer had long given up on. Checked only on the accept edge so a
      // late Reject stays available.
      if (newStatus === OrderStatus.Accepted && isAcceptWindowExpired(order.createdAt)) {
        res.status(409).json({
          success: false,
          message: "The accept window for this order has expired",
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
      if (newStatus === OrderStatus.Accepted) {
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
                // Bounded deliberately: an unbounded $near returns the nearest
                // online rider anywhere on earth, so a Nairobi order could be
                // assigned to a rider hours away. No rider inside the radius
                // means the order stays Accepted and waits.
                $maxDistance: env.RIDER_MAX_ASSIGN_DISTANCE_METERS,
              },
            },
          });

          if (rider) {
            order.riderId = rider._id as mongoose.Types.ObjectId;
            order.status = OrderStatus.RiderAssigned;
            order.statusHistory.push({
              status: OrderStatus.RiderAssigned,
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

      // Delivered and the terminal states all free the rider for the next job.
      if (
        newStatus === OrderStatus.Delivered ||
        newStatus === OrderStatus.Completed ||
        newStatus === OrderStatus.Cancelled ||
        newStatus === OrderStatus.Rejected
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

// ─── POST /api/orders/:id/otp-override — owner bypasses the delivery code ────
//
// DECISIONS.md section 14. The escape hatch for the real-world case the gate breaks:
// the customer's phone is off, or a neighbour takes the laundry, and the rider is left
// holding goods they cannot hand over.
//
// Two properties make this safe enough to exist:
//  - it is the **shop owner**, not the rider. The party the gate constrains cannot
//    lift it, and the owner is accountable for their own order.
//  - a **reason is mandatory and recorded on the order**. An unlogged override would
//    recreate exactly the hole the OTP closes.
router.post(
  "/:id/otp-override",
  authenticate,
  authorize("owner", "admin"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { reason } = z
        .object({
          // Min length is deliberate: "ok" is not an audit trail. This is the record
          // someone reads months later when a delivery is disputed.
          reason: z.string().trim().min(10).max(500),
        })
        .parse(req.body);

      const order = await Order.findById(req.params.id).select("+deliveryOtp");
      if (!order) {
        res.status(404).json({ success: false, message: "Order not found" });
        return;
      }

      // An owner may only override on their own shop's orders. Without this any owner
      // could clear the gate on any order in the system.
      if (req.user!.role === "owner") {
        const shop = await Shop.findOne({
          _id: order.shopId,
          ownerId: req.user!.userId,
        }).select("_id");
        if (!shop) {
          res.status(403).json({ success: false, message: "Not your shop's order" });
          return;
        }
      }

      if (!order.deliveryOtp) {
        res.status(409).json({
          success: false,
          message: "This order has no delivery code to override yet",
        });
        return;
      }

      if (order.deliveryOtp.verifiedAt) {
        res.status(409).json({
          success: false,
          message: "This delivery code has already been used",
        });
        return;
      }

      // overrideDeliveryOtp is pure — it returns the new state rather than mutating,
      // so the result has to be assigned back onto the document.
      order.deliveryOtp = overrideDeliveryOtp(
        order.deliveryOtp,
        req.user!.userId,
        reason
      );
      await order.save();

      res.json({
        success: true,
        message: "Delivery code overridden. The rider may now confirm delivery.",
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
