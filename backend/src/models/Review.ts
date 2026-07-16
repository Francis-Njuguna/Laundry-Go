import mongoose, { Document, Schema } from "mongoose";

export interface IReviewDocument extends Document {
  orderId: mongoose.Types.ObjectId;
  customerId: mongoose.Types.ObjectId;
  shopId: mongoose.Types.ObjectId;
  rating: number;
  comment?: string;
  createdAt: Date;
}

const ReviewSchema = new Schema<IReviewDocument>(
  {
    orderId:    { type: Schema.Types.ObjectId, ref: "Order", required: true, unique: true },
    customerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    shopId:     { type: Schema.Types.ObjectId, ref: "Shop", required: true },
    rating:     { type: Number, required: true, min: 1, max: 5 },
    comment:    { type: String },
  },
  { timestamps: true }
);

ReviewSchema.index({ shopId: 1 });
ReviewSchema.index({ customerId: 1 });

export const Review = mongoose.model<IReviewDocument>("Review", ReviewSchema);
