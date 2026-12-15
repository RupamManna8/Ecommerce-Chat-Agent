import mongoose from "mongoose";

const cartItemSchema = new mongoose.Schema({
  productId: { type: String, required: true },
  productImage: String,
  productName: String,
  productPrice: Number,
  productQuantity: { type: Number, default: 1, min: 1 },
}, { _id: false });

const wishlistItemSchema = new mongoose.Schema({
  productId: { type: String, required: true },
  productImage: String,
  productName: String,
  productPrice: Number,
}, { _id: false });

const addressSchema = new mongoose.Schema({
  label: String,
  street: String,
  city: String,
  state: String,
  pincode: String,
  country: { type: String, default: "India" },
  phone: String,
});

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  password: { type: String, select: false },
  role: { type: String, enum: ["customer", "admin"], default: "customer", select: false },
  cart: { type: [cartItemSchema], default: [] },
  wishlist: { type: [wishlistItemSchema], default: [] },
  address: { type: [addressSchema], default: [] },
  aiAppliedOperations: { type: [String], default: [], select: false },
}, { collection: "users", timestamps: true });

userSchema.statics.shoppingListFor = function (userId, fields) {
  return this.findById(userId).select(fields);
};

export default mongoose.models.User || mongoose.model("User", userSchema);
