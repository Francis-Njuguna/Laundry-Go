import mongoose, { Document, Schema } from "mongoose";

export interface IServiceDocument {
  name: string;
  price: number;
  estTurnaroundMins: number;
}

export interface IShopDocument extends Document {
  ownerId: mongoose.Types.ObjectId;
  name: string;
  address: string;
  location: {
    type: "Point";
    coordinates: [number, number]; // [lng, lat]
  };
  services: IServiceDocument[];
  hours: {
    open: string;
    close: string;
  };
  rating: number;
  totalReviews: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const ServiceSchema = new Schema<IServiceDocument>(
  {
    name:              { type: String, required: true },
    price:             { type: Number, required: true, min: 0 },
    estTurnaroundMins: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const ShopSchema = new Schema<IShopDocument>(
  {
    ownerId:  { type: Schema.Types.ObjectId, ref: "User", required: true },
    name:     { type: String, required: true, trim: true },
    address:  { type: String, required: true },
    location: {
      type:        { type: String, enum: ["Point"], required: true, default: "Point" },
      coordinates: { type: [Number], required: true }, // [lng, lat]
    },
    services:     { type: [ServiceSchema], default: [] },
    hours: {
      open:  { type: String, default: "08:00" },
      close: { type: String, default: "20:00" },
    },
    rating:       { type: Number, default: 0, min: 0, max: 5 },
    totalReviews: { type: Number, default: 0 },
    isActive:     { type: Boolean, default: true },
  },
  { timestamps: true }
);

// 2dsphere index for geospatial queries ("nearby shops")
ShopSchema.index({ location: "2dsphere" });
ShopSchema.index({ ownerId: 1 });

export const Shop = mongoose.model<IShopDocument>("Shop", ShopSchema);
