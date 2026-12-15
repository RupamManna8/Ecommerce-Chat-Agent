// Match the storefront's display rate in project/src/utils/currency.js.
export const USD_TO_INR_RATE = 93;

export function toInr(usd) {
  return Math.round(usd * USD_TO_INR_RATE * 100) / 100;
}

export function maximumCatalogPrice(inr) {
  return (inr + 0.005) / USD_TO_INR_RATE;
}
