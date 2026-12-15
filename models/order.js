import mongoose from "mongoose";

const orderSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  orderStatus: { type: String, default: "processing" },
  deliveryDate: Date,
  totalPrice: { type: Number, required: true, min: 0 },
  carrier: String,
  trackingId: String,
  items: { type: [mongoose.Schema.Types.Mixed], default: [] },
  shippingAddress: mongoose.Schema.Types.Mixed,
}, { collection: "orders", timestamps: true });

orderSchema.statics.forCustomer = function (userId, orderId) {
  return this.find({ user: userId, ...(orderId && { _id: orderId }) }).sort({ createdAt: -1 });
};

export default mongoose.models.Orders || mongoose.model("Orders", orderSchema);
