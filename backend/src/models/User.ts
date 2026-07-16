import mongoose, { Document, Schema } from "mongoose";
import bcrypt from "bcryptjs";
import { UserRole } from "@laundrygo/shared";

export interface IUserDocument extends Document {
  role: UserRole;
  name: string;
  phone: string;
  email: string;
  passwordHash: string;
  fcmToken?: string;          // for push notifications
  createdAt: Date;
  updatedAt: Date;
  comparePassword(plain: string): Promise<boolean>;
}

const UserSchema = new Schema<IUserDocument>(
  {
    role: {
      type: String,
      enum: ["customer", "owner", "rider", "admin"],
      required: true,
    },
    name:         { type: String, required: true, trim: true },
    phone:        { type: String, required: true, trim: true },
    email:        { type: String, required: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    fcmToken:     { type: String },
  },
  { timestamps: true }
);

// Unique indexes
UserSchema.index({ email: 1 }, { unique: true });
UserSchema.index({ phone: 1 }, { unique: true });

// Hash password before save
UserSchema.pre("save", async function (next) {
  if (!this.isModified("passwordHash")) return next();
  this.passwordHash = await bcrypt.hash(this.passwordHash, 12);
  next();
});

UserSchema.methods.comparePassword = function (plain: string): Promise<boolean> {
  return bcrypt.compare(plain, this.passwordHash);
};

export const User = mongoose.model<IUserDocument>("User", UserSchema);
