import mongoose, { Document, Schema } from "mongoose";
import { OrderStatus, type OrderPricing, type DeliveryOtpState } from "@laundrygo/shared";

/**
 * The stored money breakdown: everything computeOrderPricing returns except
 * `total`, which lives in `price` so the existing settlement check keeps working.
 *
 * Derived from OrderPricing rather than restated, so adding a field there is a
 * compile error here until it is stored — the order route spreads the computed
 * object straight in, and a silently-unstored field would be an unpaid one.
 */
export type OrderLedger = Omit<OrderPricing, "total">;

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
  /**
   * Money breakdown, locked in at creation. `price` above remains the amount the
   * customer owes (laundry + delivery) so the `amount === order.price` check in
   * /api/payments/cash-confirm and the rider's collect-at-door figure stay correct;
   * this records how that total splits and who is owed what.
   *
   * Optional because orders created before the ledger existed do not have it.
   */
  pricing?: OrderLedger;
  /**
   * Delivery OTP state. Optional: orders created before the gate existed, and any
   * order that has not yet reached DeliveryEnRoute, have none. `select: false` on
   * the schema keeps the hash out of every ordinary query result — the plaintext
   * code must never reach the rider app, and the hash has no business there either.
   */
  deliveryOtp?: DeliveryOtpState;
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
      default: OrderStatus.Requested,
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
    // Immutable once written: these are the figures the shop and rider are paid
    // against, so a later tier change or rate edit must not retroactively alter
    // what an existing order owes.
    pricing: {
      laundry:          { type: Number, min: 0 },
      deliveryFee:      { type: Number, min: 0 },
      distanceKm:       { type: Number, min: 0 },
      commissionRate:   { type: Number, min: 0, max: 1 },
      commissionAmount: { type: Number, min: 0 },
      shopPayout:       { type: Number, min: 0 },
      riderPayout:      { type: Number, min: 0 },
      platformNet:      { type: Number },
    },
    // select:false so the hash never rides along on an ordinary order fetch. The
    // rider app polls the order it is delivering; shipping it the hash would hand
    // an attacker the thing the gate is built on.
    deliveryOtp: {
      type: new Schema<DeliveryOtpState>(
        {
          hash:           { type: String, required: true },
          issuedAt:       { type: Date, required: true },
          expiresAt:      { type: Date, required: true },
          attempts:       { type: Number, required: true, default: 0, min: 0 },
          verifiedAt:     { type: Date },
          overriddenBy:   { type: String },
          overrideReason: { type: String },
        },
        { _id: false }
      ),
      select: false,
    },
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

/**
 * Strip the delivery OTP from every serialised order.
 *
 * `select: false` keeps the field out of ordinary queries, but a handler that asks
 * for it explicitly (the delivery route must, to verify a code) then passes the
 * document to res.json() would ship the hash to the rider app — which is precisely
 * the party the gate exists to constrain. A test caught exactly that leak. Enforcing
 * it here rather than in the route means no future handler can reintroduce it.
 *
 * The verification result the rider legitimately needs is the HTTP status, not the
 * stored state.
 */
function stripDeliveryOtp(_doc: unknown, ret: Record<string, any>) {
  delete ret.deliveryOtp;
  return ret;
}
OrderSchema.set("toJSON", { transform: stripDeliveryOtp });
OrderSchema.set("toObject", { transform: stripDeliveryOtp });

export const Order = mongoose.model<IOrderDocument>("Order", OrderSchema);
