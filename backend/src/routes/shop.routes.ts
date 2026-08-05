import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import { Shop } from "../models/Shop";
import { Order } from "../models/Order";
import { authenticate, authorize } from "../middleware/auth";
import { OrderStatus, isTerminalStatus } from "@laundrygo/shared";

const router = Router();

// ─── GET /api/shops — public: list nearby shops ───────────────────────────────
router.get("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { lng, lat, maxDistance = "5000" } = req.query;

    let shops;
    if (lng && lat) {
      // Geospatial: shops within maxDistance metres
      shops = await Shop.find({
        isActive: true,
        location: {
          $near: {
            $geometry:    { type: "Point", coordinates: [parseFloat(lng as string), parseFloat(lat as string)] },
            $maxDistance: parseInt(maxDistance as string, 10),
          },
        },
      }).limit(50);
    } else {
      shops = await Shop.find({ isActive: true }).limit(50);
    }

    res.json({ success: true, data: shops });
  } catch (err) {
    next(err);
  }
});

// ─── GET /api/shops/mine — owner's own shops ─────────────────────────────────
// Declared before /:id so "mine" is not parsed as an ObjectId.
router.get(
  "/mine",
  authenticate,
  authorize("owner"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const shops = await Shop.find({ ownerId: req.user!.userId }).sort({ createdAt: 1 });
      res.json({ success: true, data: shops });
    } catch (err) {
      next(err);
    }
  }
);

// ─── GET /api/shops/:id — public ─────────────────────────────────────────────
router.get("/:id", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const shop = await Shop.findById(req.params.id);
    if (!shop) {
      res.status(404).json({ success: false, message: "Shop not found" });
      return;
    }
    res.json({ success: true, data: shop });
  } catch (err) {
    next(err);
  }
});

// ─── GET /api/shops/:id/analytics — owner dashboard metrics ──────────────────
router.get(
  "/:id/analytics",
  authenticate,
  authorize("owner", "admin"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const shop = await Shop.findById(req.params.id);
      if (!shop) {
        res.status(404).json({ success: false, message: "Shop not found" });
        return;
      }
      if (req.user!.role === "owner" && shop.ownerId.toString() !== req.user!.userId) {
        res.status(403).json({ success: false, message: "Not your shop" });
        return;
      }

      const orders = await Order.find({ shopId: shop._id }).select(
        "status price items createdAt paymentStatus"
      );

      // Delivered and Completed both mean the shop earned the job; only the
      // settlement tail differs between them.
      const delivered = orders.filter(
        (o) => o.status === OrderStatus.Delivered || o.status === OrderStatus.Completed
      );
      const active = orders.filter((o) => !isTerminalStatus(o.status) && o.status !== OrderStatus.Delivered);

      const totalEarnings = delivered.reduce((sum, o) => sum + (o.price ?? 0), 0);
      const collected = delivered
        .filter((o) => o.paymentStatus === "paid")
        .reduce((sum, o) => sum + (o.price ?? 0), 0);

      // Busy hours: order volume bucketed by hour of day (0-23).
      const ordersByHour = Array.from({ length: 24 }, (_, hour) => ({ hour, count: 0 }));
      orders.forEach((o: any) => {
        const h = new Date(o.createdAt).getHours();
        ordersByHour[h].count += 1;
      });

      // Popular services: aggregate item quantities across all orders.
      const serviceTotals = new Map<string, { qty: number; orders: number }>();
      orders.forEach((o) => {
        o.items.forEach((item) => {
          const key = item.type.toLowerCase();
          const prev = serviceTotals.get(key) ?? { qty: 0, orders: 0 };
          serviceTotals.set(key, { qty: prev.qty + item.qty, orders: prev.orders + 1 });
        });
      });
      const popularServices = [...serviceTotals.entries()]
        .map(([name, v]) => ({ name, qty: v.qty, orders: v.orders }))
        .sort((a, b) => b.qty - a.qty);

      const statusCounts = orders.reduce<Record<string, number>>((acc, o) => {
        acc[o.status] = (acc[o.status] ?? 0) + 1;
        return acc;
      }, {});

      res.json({
        success: true,
        data: {
          totalOrders: orders.length,
          deliveredOrders: delivered.length,
          activeOrders: active.length,
          totalEarnings,
          collectedEarnings: collected,
          avgOrderValue: delivered.length ? Math.round(totalEarnings / delivered.length) : 0,
          rating: shop.rating,
          totalReviews: shop.totalReviews,
          ordersByHour,
          popularServices,
          statusCounts,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

const CreateShopSchema = z.object({
  name:    z.string().min(2),
  address: z.string().min(5),
  location: z.object({
    coordinates: z.tuple([z.number(), z.number()]), // [lng, lat]
  }),
  services: z
    .array(
      z.object({
        name:              z.string(),
        price:             z.number().min(0),
        estTurnaroundMins: z.number().min(0),
      })
    )
    .optional(),
  hours: z
    .object({ open: z.string(), close: z.string() })
    .optional(),
});

// ─── POST /api/shops — owner only ────────────────────────────────────────────
router.post(
  "/",
  authenticate,
  authorize("owner"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = CreateShopSchema.parse(req.body);

      const shop = await Shop.create({
        ownerId:  req.user!.userId,
        name:     body.name,
        address:  body.address,
        location: {
          type:        "Point",
          coordinates: body.location.coordinates,
        },
        services: body.services ?? [],
        hours:    body.hours,
      });

      res.status(201).json({ success: true, data: shop });
    } catch (err) {
      next(err);
    }
  }
);

// ─── PATCH /api/shops/:id — owner only ───────────────────────────────────────
router.patch(
  "/:id",
  authenticate,
  authorize("owner"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const shop = await Shop.findOne({ _id: req.params.id, ownerId: req.user!.userId });
      if (!shop) {
        res.status(404).json({ success: false, message: "Shop not found or not yours" });
        return;
      }

      const allowed = ["name", "address", "services", "hours", "isActive"] as const;
      allowed.forEach((key) => {
        if (req.body[key] !== undefined) (shop as any)[key] = req.body[key];
      });

      await shop.save();
      res.json({ success: true, data: shop });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
