import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import { User } from "../models/User";
import { Rider } from "../models/Rider";
import { signToken } from "../utils/jwt";
import { authenticate } from "../middleware/auth";
import { loginLimiter, registerLimiter } from "../middleware/rateLimit";

const router = Router();

// ─── Validation schemas ──────────────────────────────────────────────────────
const RegisterSchema = z.object({
  name:        z.string().min(2),
  email:       z.string().email(),
  phone:       z.string().min(7),
  password:    z.string().min(8),
  role:        z.enum(["customer", "owner", "rider"]),
  vehicleType: z.enum(["bicycle", "motorbike", "car"]).optional(),
});

const LoginSchema = z.object({
  email:    z.string().email(),
  password: z.string().min(1),
});

// ─── POST /api/auth/register ─────────────────────────────────────────────────
router.post(
  "/register",
  registerLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = RegisterSchema.parse(req.body);

      const existing = await User.findOne({ email: body.email });
      if (existing) {
        res.status(409).json({ success: false, message: "Email already in use" });
        return;
      }

      // passwordHash field is hashed by the pre-save hook in User model
      const user = await User.create({
        name:         body.name,
        email:        body.email,
        phone:        body.phone,
        role:         body.role,
        passwordHash: body.password,
      });

      // If registering as rider, create a rider profile
      if (body.role === "rider") {
        if (!body.vehicleType) {
          res.status(400).json({ success: false, message: "vehicleType required for rider" });
          return;
        }
        await Rider.create({
          userId:      user._id,
          vehicleType: body.vehicleType,
        });
      }

      const token = signToken({ userId: user._id.toString(), role: user.role });

      res.status(201).json({
        success: true,
        data: {
          token,
          user: {
            _id:   user._id,
            name:  user.name,
            email: user.email,
            phone: user.phone,
            role:  user.role,
          },
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

// ─── POST /api/auth/login ────────────────────────────────────────────────────
router.post(
  "/login",
  loginLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = LoginSchema.parse(req.body);

      const user = await User.findOne({ email: body.email });
      if (!user || !(await user.comparePassword(body.password))) {
        res.status(401).json({ success: false, message: "Invalid credentials" });
        return;
      }

      const token = signToken({ userId: user._id.toString(), role: user.role });

      res.json({
        success: true,
        data: {
          token,
          user: {
            _id:   user._id,
            name:  user.name,
            email: user.email,
            phone: user.phone,
            role:  user.role,
          },
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

// ─── GET /api/auth/me ────────────────────────────────────────────────────────
router.get(
  "/me",
  authenticate,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = await User.findById(req.user!.userId).select("-passwordHash");
      if (!user) {
        res.status(404).json({ success: false, message: "User not found" });
        return;
      }
      res.json({ success: true, data: user });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
