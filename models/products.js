import mongoose from "mongoose";

const productSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  slug: { type: String, trim: true, index: true },
  category: { type: String, trim: true, index: true },
  brand: { type: String, trim: true, index: true },
  price: { type: Number, required: true, min: 0 },
  stock: { type: Number, default: 0, min: 0 },
  images: { type: [String], default: [] },
  description: String,
  specifications: { type: mongoose.Schema.Types.Mixed, default: {} },
  rating: { type: Number, default: 0 },
  reviewCount: { type: Number, default: 0 },
  features: { type: [String], default: [] },
  tags: { type: [String], default: [] },
  useCases: { type: [String], default: [] },
}, { collection: "products", timestamps: true });

export default mongoose.models.Products || mongoose.model("Products", productSchema);
