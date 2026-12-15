import User from "../models/user.js";
import Orders from "../models/order.js";
import Products from "../models/products.js";
import { liveProducts } from "../retrieval/retrieval.js";
import { toInr } from "./currency.js";
import { cachedAccount } from "../memory/account-cache.js";

export const cents = price => Math.round(price * 100);
export function optimizeBudget(groups, maxBudget, compatible = () => true) {
  if (!groups.length || groups.some(group => !group.length)) return null;
  const cheapest = groups.map(group => Math.min(...group.map(product => cents(product.price))));
  const suffix = [...cheapest, 0];
  for (let i = groups.length - 1; i >= 0; i--) suffix[i] += suffix[i + 1];
  const cap = cents(maxBudget);
  let best;
  function visit(index, products, total, penalty) {
    if (total + suffix[index] > cap || (best && penalty > best.penalty)) return;
    if (index === groups.length) {
      if (!best || penalty < best.penalty || (penalty === best.penalty && total < best.total)) best = { products, total, penalty };
      return;
    }
    groups[index].forEach((product, rank) => {
      if (product.stock > 0 && !products.some(row => row._id === product._id) && compatible(products, product)) {
        visit(index + 1, [...products, product], total + cents(product.price), penalty + rank);
      }
    });
  }
  visit(0, [], 0, 0);
  return best ? { products: best.products, total: best.total / 100, remaining: (cap - best.total) / 100 } : null;
}

export function compatibility(products, pairs) {
  const checks = pairs.map(({ left, right, leftSpec, rightSpec }) => {
    const lookup = (index, key) => Object.entries(products[index]?.specifications || {})
      .find(([name]) => name.toLowerCase() === key.toLowerCase())?.[1];
    const a = lookup(left, leftSpec);
    const b = lookup(right, rightSpec);
    return { left, right, leftSpec, rightSpec, status: !a || !b ? "unknown" : a.trim().toLowerCase() === b.trim().toLowerCase() ? "match" : "different" };
  });
  return { checks, verified: Boolean(checks.length) && checks.every(check => check.status === "match") };
}

async function account(userId) {
  const user = await cachedAccount(userId, () => User.shoppingListFor(userId, "name email cart wishlist address._id").maxTimeMS(1500).lean());
  if (!user) throw new Error("Account unavailable");
  return user;
}

export async function readAccountProfile(userId) {
  const { name, email } = await account(userId);
  return { name, email };
}

export async function readSavedAddressCount(userId) {
  const user = await account(userId);
  return { count: user.address?.length ?? 0 };
}

export async function savedProductIds(userId, collection) {
  const user = await account(userId);
  return [...new Set((user[collection] || []).map(line => line.productId).filter(id => /^[a-f\d]{24}$/i.test(id)))];
}

export async function readList(userId, collection, includeDetails = false) {
  const user = await account(userId);
  const lines = user[collection] || [];
  const ids = lines.map(line => line.productId).filter(id => /^[a-f\d]{24}$/i.test(id));
  const products = ids.length ? await liveProducts(ids) : [];
  const byId = new Map(products.map(product => [product._id, product]));
  const items = lines.map(line => ({
    id: line.productId, name: byId.get(line.productId)?.name || line.productName,
    quantity: collection === "cart" ? line.productQuantity ?? 1 : 1,
    price: byId.get(line.productId)?.price ?? null,
    available: (byId.get(line.productId)?.stock ?? 0) >= (collection === "cart" ? line.productQuantity ?? 1 : 1),
  }));
  const total = items.every(item => item.price != null) ? items.reduce((sum, item) => sum + cents(item.price) * item.quantity, 0) / 100 : null;
  return { items, total, ready: items.length > 0 && items.every(item => item.available),
    ...(includeDetails && { details: products.slice(0, 12) }) };
}

export async function mutateList(userId, action, rows, operationId, budget, signal, approvedProducts) {
  const collection = action.includes("wishlist") ? "wishlist" : "cart";
  const adding = action.startsWith("add");
  const removing = action.startsWith("remove");
  const ids = rows.map(row => row.id);
  const products = removing ? [] : await liveProducts(ids, { includeCatalogPrice: true });
  if (!removing && products.length !== ids.length) throw new Error("Product unavailable");
  if (!removing && approvedProducts && products.some((product, index) => cents(product.price) !== cents(approvedProducts[index]?.price))) {
    throw new Error("Price changed since approval");
  }
  if (collection === "cart" && !removing && products.some((product, index) => product.stock < rows[index].quantity)) {
    throw new Error("Quantity unavailable");
  }
  const user = await User.findById(userId).select(`${collection} updatedAt +aiAppliedOperations`).maxTimeMS(3500).lean();
  if (!user) throw new Error("Account unavailable");
  if (user.aiAppliedOperations?.includes(operationId)) return { applied: true, collection };
  const existing = user[collection] || [];
  if (!removing && !adding && ids.some(id => !existing.some(line => line.productId === id))) throw new Error("Item missing");
  const set = new Map(existing.map(line => [line.productId, line]));
  if (removing) ids.forEach(id => set.delete(id));
  else products.forEach((product, index) => {
    const quantity = adding ? set.get(product._id)?.productQuantity ?? rows[index].quantity : rows[index].quantity;
    if (collection === "cart" && quantity > product.stock) throw new Error("Quantity unavailable");
    set.set(product._id, {
      ...set.get(product._id), productId: product._id, productImage: product.images?.[0],
      productName: product.name, productPrice: product.catalogPrice,
      ...(collection === "cart" && { productQuantity: quantity }),
    });
  });
  if (collection === "cart" && !removing && budget != null) {
    const selected = products.reduce((sum, product, index) => sum + cents(product.price) * (set.get(product._id).productQuantity || rows[index].quantity), 0);
    if (selected > cents(budget)) throw new Error("Price changed beyond approved budget");
  }
  signal?.throwIfAborted();
  const result = await User.updateOne({
    _id: userId, updatedAt: user.updatedAt ?? { $exists: false }, aiAppliedOperations: { $ne: operationId },
  }, {
    $set: { [collection]: [...set.values()] },
    $push: { aiAppliedOperations: { $each: [operationId], $slice: -250 } },
  }, { runValidators: true, maxTimeMS: 4500 });
  if (!result.modifiedCount) throw new Error("Cart or wishlist changed. Review and request the action again.");
  return { applied: true, collection };
}

export async function readOrders(userId, orderId, limit = 5) {
  const rows = await Orders.forCustomer(userId, orderId)
    .select("orderStatus createdAt deliveryDate totalPrice carrier trackingId").limit(limit).maxTimeMS(3500).lean();
  return rows.map(row => ({ id: String(row._id), status: row.orderStatus, createdAt: row.createdAt.toISOString(),
    deliveryDate: row.deliveryDate?.toISOString(), total: toInr(row.totalPrice), carrier: row.carrier, trackingId: row.trackingId }));
}

export async function readCatalogCategories() {
  const rows = await Products.aggregate([
    { $group: { _id: "$category", count: { $sum: 1 }, inStockCount: { $sum: { $cond: [{ $gt: ["$stock", 0] }, 1, 0] } } } },
    { $sort: { count: -1, _id: 1 } },
  ]).option({ maxTimeMS: 2000 });
  const categories = rows
    .filter(row => typeof row._id === "string" && row._id.trim())
    .map(row => ({
      name: row._id.trim(),
      count: row.count,
      inStockCount: row.inStockCount,
    }));
  const totalProducts = categories.reduce((sum, cat) => sum + cat.count, 0);
  return {
    totalCategories: categories.length,
    totalProducts,
    categories,
  };
}
