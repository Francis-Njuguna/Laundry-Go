import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import { Shop } from "../models/Shop";
import { authenticate, authorize } from "../middleware/auth";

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
