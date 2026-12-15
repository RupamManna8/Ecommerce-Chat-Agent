export const PAGE_DIRECTORY = [
  {
    id: "home",
    title: "Home Storefront",
    path: "/",
    summary: "Featured collections, new seasonal drops, and quick category navigation.",
    keywords: ["home", "storefront", "landing", "main", "featured", "drops"],
  },
  {
    id: "products",
    title: "Catalog & Search",
    path: "/products",
    summary: "Browse the full catalog, filter by category, sort products, and use live autocomplete search.",
    keywords: ["catalog", "shop", "browse", "search", "filter", "products", "categories", "all items"],
  },
  {
    id: "tshirts",
    title: "T-Shirts & Tops",
    path: "/products/tshirts",
    summary: "Browse casual shirts, graphic tees, and everyday tops.",
    keywords: ["tshirts", "t-shirts", "shirts", "tops", "tees", "casual"],
  },
  {
    id: "pants",
    title: "Pants & Trousers",
    path: "/products/pants",
    summary: "Browse tailored chinos, denim, trousers, and bottoms.",
    keywords: ["pants", "trousers", "jeans", "chinos", "bottoms"],
  },
  {
    id: "electronics",
    title: "Electronics & Tech",
    path: "/products/electronics",
    summary: "Shop gadgets, audio accessories, and tech essentials.",
    keywords: ["electronics", "tech", "gadgets", "audio", "devices"],
  },
  {
    id: "wiring",
    title: "Wiring & Cables",
    path: "/products/wiring-cables",
    summary: "Shop power cords, adapters, and wiring accessories.",
    keywords: ["wiring", "cables", "power", "adapters", "cords"],
  },
  {
    id: "accessories",
    title: "Accessories",
    path: "/products/accessories",
    summary: "Shop caps, gloves, belts, watches, and everyday accessories.",
    keywords: ["accessories", "caps", "gloves", "watches", "belts"],
  },
  {
    id: "login",
    title: "Sign In",
    path: "/login",
    summary: "Sign in with email and password or one-click Google login.",
    keywords: ["login", "log in", "sign in", "signin", "google login", "account access"],
  },
  {
    id: "signup",
    title: "Create Account",
    path: "/signup",
    summary: "Register a new LumGrid account with full name, email, and password or Google.",
    keywords: ["signup", "sign up", "register", "create account", "join", "new account"],
  },
  {
    id: "forgot_password",
    title: "Reset Password",
    path: "/auth/forget_password",
    summary: "Request a password reset email and update your password securely.",
    keywords: ["forgot password", "reset password", "recover", "locked out"],
  },
  {
    id: "cart",
    title: "Shopping Cart",
    path: "/cart",
    summary: "Review cart items, adjust quantities, check INR subtotal, and proceed to checkout.",
    keywords: ["cart", "bag", "basket", "quantity", "subtotal"],
  },
  {
    id: "wishlist",
    title: "Saved Wishlist",
    path: "/wishlist",
    summary: "View saved favorite products and move items to your cart anytime.",
    keywords: ["wishlist", "saved", "favorites", "likes"],
  },
  {
    id: "checkout",
    title: "Checkout & Payment",
    path: "/checkout",
    summary: "Select or verify an Indian delivery address, complete verification, and pay via Razorpay or Cash on Delivery.",
    keywords: ["checkout", "pay", "payment", "razorpay", "upi", "card", "cod", "cash on delivery", "place order"],
  },
  {
    id: "history",
    title: "Orders & Tracking",
    path: "/history",
    summary: "Track live order status, view delivery details, and cancel orders before they ship.",
    keywords: ["orders", "history", "track", "tracking", "cancel order", "shipment", "delivery"],
  },
  {
    id: "profile",
    title: "Profile & Addresses",
    path: "/profile",
    summary: "Manage your name, avatar photo, and saved delivery addresses with 6-digit Indian pincode lookup.",
    keywords: ["profile", "address", "pincode", "avatar", "account settings", "phone verification"],
  },
  {
    id: "assistant",
    title: "Lum AI Assistant",
    path: "/assistant",
    summary: "Full-page shopping assistant for product discovery, bundles, comparisons, orders, and store help.",
    keywords: ["assistant", "lum", "chat", "chatbot", "help"],
  },
];

export const STORE_GUIDE = [
  {
    id: "trust",
    title: "Why LumGrid is Trusted & Secure",
    keywords: ["trust", "trusted", "legit", "real", "fake", "scam", "safe", "safety", "secure", "security", "reliable", "authentic", "genuine"],
    summary: "Yes — LumGrid is built with secure checkout, verified customer accounts, transparent order tracking, and buyer protections 🛡️.",
    highlights: [
      "Payments: 256-bit encrypted Razorpay checkout (UPI, Cards, Netbanking) plus Cash on Delivery (COD).",
      "Authentication: Signed HTTP-only session cookies, Google OAuth, and phone/pincode verification at checkout.",
      "Buyer protection: Express dispatch (< 24 hrs), 14-day hassle-free returns, live tracking, and pre-shipment order cancellation.",
    ],
    steps: [
      "Pay safely online with Razorpay or choose Cash on Delivery (COD) if you prefer paying at your doorstep.",
      "Track every order stage or cancel unshipped orders directly from Orders & Tracking.",
    ],
    pageIds: ["checkout", "history", "profile"],
  },
  {
    id: "login",
    title: "How to Sign In, Sign Up, or Reset Password",
    keywords: ["login", "log in", "sign in", "signin", "signup", "sign up", "register", "create account", "password", "forgot", "reset", "google", "authenticate"],
    summary: "You can sign in or create an account in seconds using email/password or Google Sign-In, and you stay right on your current page 👌.",
    highlights: [
      "Supports Email + Password as well as one-click Google login.",
      "Redirects you back to the page you were viewing after signing in.",
    ],
    steps: [
      "Open Sign In (/login) or Create Account (/signup) from the top navigation bar.",
      "Enter your email and password, or click Continue with Google.",
      "Forgot your password? Use Reset Password (/auth/forget_password) to receive a recovery link by email.",
    ],
    pageIds: ["login", "signup", "forgot_password"],
  },
  {
    id: "order",
    title: "How to Place & Track an Order",
    keywords: ["order", "how to order", "buy", "purchase", "how to buy", "place order", "shop", "cancel", "track"],
    summary: "Ordering on LumGrid takes four quick steps: pick items, review your cart, confirm address & payment at checkout, and track in Orders 🛍️.",
    highlights: [
      "Express dispatch within 24 hours on confirmed orders.",
      "Cancel any order before it ships right from your Orders & Tracking page.",
    ],
    steps: [
      "Browse products on Catalog (/products) and open any item to pick options and click Add to Cart.",
      "Open Shopping Cart (/cart) to adjust quantities and click Proceed to Checkout.",
      "On Checkout (/checkout), pick or verify your delivery address (6-digit pincode + phone check) and confirm the quick verification code.",
      "Choose Razorpay or Cash on Delivery (COD) to place your order, then track it anytime in Orders & Tracking (/history).",
    ],
    pageIds: ["products", "cart", "checkout", "history"],
  },
  {
    id: "payment",
    title: "Payment Methods & Checkout Info",
    keywords: ["pay", "payment", "payments", "how to pay", "razorpay", "cod", "cash on delivery", "upi", "card", "credit", "debit", "netbanking", "currency", "inr", "tax", "gst"],
    summary: "LumGrid displays all prices in INR and supports both encrypted Razorpay online payments (UPI, Cards, Netbanking) and Cash on Delivery (COD) 💳.",
    highlights: [
      "Online Payment: 256-bit encrypted Razorpay gateway supporting UPI, Credit/Debit Cards, and Netbanking.",
      "Cash on Delivery: Pay at your doorstep when your package arrives.",
      "Transparent summary: Subtotal, shipping, and 8% tax breakdown shown before confirming.",
    ],
    steps: [
      "Go to Shopping Cart (/cart) and click Proceed to Checkout (/checkout).",
      "Select or verify your shipping address and complete the quick human verification check.",
      "Pick Razorpay (Online) or Cash on Delivery (COD) and confirm your order.",
    ],
    pageIds: ["checkout", "cart", "history"],
  },
  {
    id: "shipping_returns",
    title: "Shipping, Delivery & Returns",
    keywords: ["shipping", "ship", "delivery", "deliver", "return", "returns", "refund", "refunds", "exchange", "warranty", "cancel", "pincode"],
    summary: "LumGrid offers express dispatch in under 24 hours, pincode-validated Indian delivery, 14-day hassle-free returns, and pre-shipment cancellations 📦.",
    highlights: [
      "Express Shipping: Orders dispatch in under 24 hours.",
      "14-Day Returns: Seamless returns within 14 days of delivery.",
      "Cancellations: Cancel directly on Orders & Tracking (/history) anytime before the order ships.",
    ],
    steps: [
      "Save or validate your 6-digit Indian pincode in Profile & Addresses (/profile) or at Checkout (/checkout).",
      "Check live shipping status, carrier, and tracking ID in Orders & Tracking (/history).",
      "Need to cancel? Open Orders & Tracking (/history) while the order status is still before Shipped.",
    ],
    pageIds: ["history", "profile", "checkout"],
  },
  {
    id: "profile_addresses",
    title: "Managing Profile, Avatar & Saved Addresses",
    keywords: ["profile", "address", "addresses", "pincode", "avatar", "photo", "picture", "phone", "verify"],
    summary: "Manage your profile photo, account info, and verified Indian delivery addresses anytime from Profile & Addresses 📍.",
    highlights: [
      "Defaults to a clean initial-letter avatar until you upload your own photo.",
      "Automatic city/state lookup from any 6-digit Indian pincode plus quick phone verification.",
    ],
    steps: [
      "Open Profile & Addresses (/profile) from the user menu in the top bar.",
      "Hover over your avatar to upload a custom picture, or edit your profile details.",
      "Add a delivery address using your 6-digit pincode and verify your phone number to save it.",
    ],
    pageIds: ["profile", "checkout"],
  },
  {
    id: "directory",
    title: "LumGrid Page Info Directory",
    keywords: ["directory", "pages", "page info", "page", "sitemap", "site map", "navigation", "navigate", "where", "routes", "features", "website", "about"],
    summary: "Here is the complete LumGrid Page Info Directory — click any page below to jump straight there 🧭.",
    highlights: [
      "Shop: Home (/), Full Catalog (/products), Category collections, Product Details (/product/:id).",
      "Bag & Account: Cart (/cart), Wishlist (/wishlist), Checkout (/checkout), Orders (/history), Profile (/profile).",
      "Access & Help: Sign In (/login), Create Account (/signup), Password Reset (/auth/forget_password), Lum (/assistant).",
    ],
    steps: [],
    pageIds: ["products", "tshirts", "pants", "electronics", "cart", "wishlist", "checkout", "history", "profile", "login", "signup", "assistant"],
  },
];

function scoreTerms(text, terms) {
  const haystack = text.toLowerCase();
  return terms.reduce((score, term) => (haystack.includes(term) ? score + 1 : score), 0);
}

export function lookupStoreGuide(rawQuery = "") {
  const query = String(rawQuery || "").trim().toLowerCase();
  const terms = [...new Set((query.match(/[\p{L}\p{N}-]{2,}/gu) || []).map((t) => t.toLowerCase()))];

  let bestTopic = STORE_GUIDE.find((topic) => topic.id === "directory");
  let bestScore = -1;

  for (const topic of STORE_GUIDE) {
    const keywordScore = topic.keywords.reduce((acc, kw) => {
      if (query.includes(kw)) return acc + (kw.includes(" ") ? 5 : 3);
      return acc;
    }, 0);
    const termScore = scoreTerms(`${topic.title} ${topic.summary} ${topic.keywords.join(" ")}`, terms);
    const total = keywordScore + termScore;
    if (total > bestScore) {
      bestScore = total;
      bestTopic = topic;
    }
  }

  // If the user explicitly asks for directory/all pages, prefer directory topic unless another topic scored strongly
  if (/\b(?:page\s*(?:info|directory)|sitemap|all pages|list pages)\b/i.test(query)) {
    bestTopic = STORE_GUIDE.find((topic) => topic.id === "directory");
  }

  const byId = new Map(PAGE_DIRECTORY.map((p) => [p.id, p]));
  let pages = (bestTopic.pageIds || []).map((id) => byId.get(id)).filter(Boolean);

  // Also include any specific pages matching terms in the query (up to 8 total)
  const matchedPages = PAGE_DIRECTORY.filter((p) =>
    scoreTerms(`${p.title} ${p.summary} ${p.keywords.join(" ")} ${p.path}`, terms) > 0
  );
  for (const p of matchedPages) {
    if (!pages.some((existing) => existing.id === p.id)) {
      pages.push(p);
    }
  }
  pages = pages.slice(0, bestTopic.id === "directory" ? 12 : 6).map(({ id, title, path, summary }) => ({
    id,
    title,
    path,
    summary,
  }));

  return {
    topic: bestTopic.id,
    title: bestTopic.title,
    summary: bestTopic.summary,
    highlights: bestTopic.highlights,
    steps: bestTopic.steps,
    pages,
  };
}
