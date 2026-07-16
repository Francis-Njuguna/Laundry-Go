import mongoose, { Document, Schema } from "mongoose";

export interface IRiderDocument extends Document {
  userId: mongoose.Types.ObjectId;
  vehicleType: "bicycle" | "motorbike" | "car";
  isOnline: boolean;
  currentLocation: {
    type: "Point";
    coordinates: [number, number]; // [lng, lat]
  };
  activeOrderId?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const RiderSchema = new Schema<IRiderDocument>(
  {
    userId:      { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    vehicleType: { type: String, enum: ["bicycle", "motorbike", "car"], required: true },
    isOnline:    { type: Boolean, default: false },
    currentLocation: {
      type:        { type: String, enum: ["Point"], default: "Point" },
      coordinates: { type: [Number], default: [0, 0] }, // [lng, lat]
    },
    activeOrderId: { type: Schema.Types.ObjectId, ref: "Order", default: null },
  },
  { timestamps: true }
);

// 2dsphere index for nearest-rider geospatial lookups
RiderSchema.index({ currentLocation: "2dsphere" });
RiderSchema.index({ isOnline: 1 });

export const Rider = mongoose.model<IRiderDocument>("Rider", RiderSchema);
