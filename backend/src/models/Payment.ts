import mongoose, { Document, Schema } from "mongoose";

export interface IPaymentDocument extends Document {
  orderId: mongoose.Types.ObjectId;
  amount: number;
  method: "card" | "mobile_money" | "cash";
  status: "pending" | "paid" | "failed" | "refunded";
  providerRef?: string;   // Stripe charge ID, M-Pesa transaction ID, etc.
  createdAt: Date;
  updatedAt: Date;
}

const PaymentSchema = new Schema<IPaymentDocument>(
  {
    orderId:     { type: Schema.Types.ObjectId, ref: "Order", required: true },
    amount:      { type: Number, required: true, min: 0 },
    method:      { type: String, enum: ["card", "mobile_money", "cash"], required: true },
    status:      { type: String, enum: ["pending", "paid", "failed", "refunded"], default: "pending" },
    providerRef: { type: String },
  },
  { timestamps: true }
);

PaymentSchema.index({ orderId: 1 });

export const Payment = mongoose.model<IPaymentDocument>("Payment", PaymentSchema);
