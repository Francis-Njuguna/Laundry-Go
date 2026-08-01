import mongoose, { Document, Schema } from "mongoose";
import { OrderStatus } from "@laundrygo/shared";

export interface IOrderItemDocument {
  type: string;
  qty: number;
  notes?: string;
}

export interface IStatusHistoryDocument {
  status: OrderStatus;
  changedBy: mongoose.Types.ObjectId;
  timestamp: Date;
}

export interface IOrderDocument extends Document {
  customerId: mongoose.Types.ObjectId;
  shopId: mongoose.Types.ObjectId;
  riderId?: mongoose.Types.ObjectId;
  status: OrderStatus;
  items: IOrderItemDocument[];
  pickup: {
    address: string;
    location: { type: "Point"; coordinates: [number, number] };
    windowStart?: Date;
    windowEnd?: Date;
    specialInstructions?: string;
    photoUrls?: string[];
  };
  dropoff: {
    address: string;
    location: { type: "Point"; coordinates: [number, number] };
    photoUrls?: string[];
  };
  price: number;
  paymentStatus: "pending" | "paid" | "failed" | "refunded";
  paymentMethod: "card" | "mobile_money" | "cash";
  statusHistory: IStatusHistoryDocument[];
  createdAt: Date;
  updatedAt: Date;
}

const OrderItemSchema = new Schema<IOrderItemDocument>(
  {
    type:  { type: String, required: true },
    qty:   { type: Number, required: true, min: 1 },
    notes: { type: String },
  },
  { _id: false }
);

const StatusHistorySchema = new Schema<IStatusHistoryDocument>(
  {
    status:    { type: String, enum: Object.values(OrderStatus), required: true },
    changedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    timestamp: { type: Date, default: () => new Date() },
  },
  { _id: false }
);

const GeoPointSchema = {
  type:        { type: String, enum: ["Point"], default: "Point" },
  coordinates: { type: [Number], required: true }, // [lng, lat]
};

const OrderSchema = new Schema<IOrderDocument>(
  {
    customerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    shopId:     { type: Schema.Types.ObjectId, ref: "Shop", required: true },
    riderId:    { type: Schema.Types.ObjectId, ref: "Rider", default: null },
    status: {
      type:    String,
      enum:    Object.values(OrderStatus),
      default: OrderStatus.REQUESTED,
    },
    items: { type: [OrderItemSchema], required: true },
    pickup: {
      address:             { type: String, required: true },
      location:            GeoPointSchema,
      windowStart:         { type: Date },
      windowEnd:           { type: Date },
      specialInstructions: { type: String },
      photoUrls:           { type: [String], default: [] },
    },
    dropoff: {
      address:   { type: String, required: true },
      location:  GeoPointSchema,
      photoUrls: { type: [String], default: [] },
    },
    price:         { type: Number, required: true, min: 0 },
    paymentStatus: {
      type:    String,
      enum:    ["pending", "paid", "failed", "refunded"],
      default: "pending",
    },
    paymentMethod: {
      type:    String,
      enum:    ["card", "mobile_money", "cash"],
      default: "cash",
    },
    statusHistory: { type: [StatusHistorySchema], default: [] },
  },
  { timestamps: true }
);

// 2dsphere indexes for geospatial queries on order locations
OrderSchema.index({ "pickup.location": "2dsphere" });
OrderSchema.index({ "dropoff.location": "2dsphere" });
OrderSchema.index({ customerId: 1, createdAt: -1 });
OrderSchema.index({ shopId: 1, createdAt: -1 });
OrderSchema.index({ riderId: 1, createdAt: -1 });
OrderSchema.index({ status: 1 });

export const Order = mongoose.model<IOrderDocument>("Order", OrderSchema);
