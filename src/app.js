import cors from "cors";
import express from "express";
import Stripe from "stripe";
import { ObjectId } from "mongodb";
import { databaseMiddleware } from "./middleware/databaseMiddleware.js";
import { verifyAdmin } from "./middleware/verifyAdmin.js";
import { verifyBetterAuth } from "./middleware/verifyBetterAuth.js";
import adminRoutes from "./module/admin/route.js";
import aiRoutes from "./module/ai/route.js";
import analyticsRoutes from "./module/analytics/route.js";
import featureListingRoute from "./module/listing/featureRoute.js";
import listingRoutes from "./module/listing/route.js";
import messagesRoute from "./module/messages/route.js";
import orderRoutes from "./module/order/route.js";
import paymentRoutes from "./module/payment/route.js";
import reviewRoutes from "./module/review/route.js";
import userRoutes from "./module/user/route.js";
import wishlistRoutes from "./module/wishlist/route.js";

const app = express();
app.set("etag", false);
app.set("trust proxy", 1);

let stripeClient = null;

const getStripe = () => {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  if (!stripeClient) {
    stripeClient = new Stripe(key);
  }
  return stripeClient;
};

const allowedOrigins = (process.env.CLIENT_URL || "http://localhost:3000")
  .split(",")
  .map((origin) => origin.trim().replace(/\/+$/, ""))
  .filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      const normalized = origin.trim().replace(/\/+$/, "");
      if (allowedOrigins.includes(normalized)) {
        return callback(null, true);
      }
      return callback(new Error("Not allowed by CORS"));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "Cache-Control", "Pragma"],
  })
);

app.use(databaseMiddleware);

// Webhook MUST stay BEFORE app.use(express.json()) so signature verification works
app.post(
  "/api/payments/stripe/webhook",
  express.raw({ type: "application/json" }),
  async (req, res) => {
    const stripe = getStripe();
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!stripe || !webhookSecret) {
      return res.status(500).send("Stripe webhook is not configured");
    }

    const sig = req.headers["stripe-signature"];
    let event;

    try {
      event = stripe.webhooks.constructEvent(req.body, sig, webhookSecret);
    } catch (err) {
      return res.status(400).send(`Webhook Error: ${err.message}`);
    }

    if (event.type === "checkout.session.completed") {
      const session = event.data.object;
      const db = req.app.locals.db || req.db;
      const orderId = session.metadata?.orderId;
      const listingId = session.metadata?.listingId;
      const buyerId = session.metadata?.buyerId || null;
      const transactionId = session.payment_intent || session.id;

      if (db && orderId && ObjectId.isValid(orderId)) {
        const order = await db
          .collection("orders")
          .findOne({ _id: new ObjectId(orderId) });

        await db.collection("orders").updateOne(
          { _id: new ObjectId(orderId) },
          {
            $set: {
              paymentStatus: "paid",
              status: "confirmed",
              transactionId,
              paidAt: new Date(),
              updatedAt: new Date(),
            },
          }
        );

        const amount = Number(
          order?.totalPrice ?? order?.amount ?? (session.amount_total || 0) / 100
        );

        await db.collection("payments").updateOne(
          { transactionId },
          {
            $setOnInsert: {
              orderId: String(orderId),
              listingId: listingId ? String(listingId) : null,
              buyerId: buyerId
                ? String(buyerId)
                : order?.buyerId
                  ? String(order.buyerId)
                  : null,
              sellerId: order?.sellerId ? String(order.sellerId) : null,
              amount,
              method: "stripe",
              gateway: "stripe",
              transactionId,
              status: "paid",
              createdAt: new Date(),
            },
          },
          { upsert: true }
        );
      }

      if (db && listingId && ObjectId.isValid(listingId)) {
        await db.collection("listings").updateOne(
          { _id: new ObjectId(listingId) },
          { $set: { status: "sold", updatedAt: new Date() } }
        );
      }
    }

    return res.json({ received: true });
  }
);

app.use(express.json());

app.get("/", (req, res) => {
  res.status(200).json({ message: "Bechedaw server is running" });
});

app.get("/api/categories", async (req, res) => {
  try {
    const db = req.app.locals.db || req.db;
    if (!db) {
      return res.status(503).json({ message: "Database connection unavailable" });
    }

    const categories = await db
      .collection("categories")
      .aggregate([
        {
          $lookup: {
            from: "listings",
            let: {
              catName: { $toLower: { $ifNull: ["$name", ""] } },
              catSlug: { $toLower: { $ifNull: ["$slug", ""] } },
            },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $in: [
                      { $toLower: { $ifNull: ["$category", ""] } },
                      ["$$catName", "$$catSlug"],
                    ],
                  },
                },
              },
              { $count: "count" },
            ],
            as: "listingCounts",
          },
        },
        {
          $addFields: {
            listingsCount: {
              $ifNull: [{ $arrayElemAt: ["$listingCounts.count", 0] }, 0],
            },
          },
        },
        { $project: { listingCounts: 0 } },
        { $sort: { name: 1 } },
      ])
      .toArray();

    return res.status(200).json({ categories });
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Failed to load categories", error: err.message });
  }
});

app.get("/api/admin/stats", verifyBetterAuth, verifyAdmin, async (req, res) => {
  try {
    const db = req.app.locals.db || req.db;
    if (!db) {
      return res.status(503).json({ message: "Database connection unavailable" });
    }

    const [
      totalUsers,
      totalSellers,
      pendingSellers,
      approvedSellers,
      listingsDocs,
      totalOrders,
      revenueAgg,
      orderTrends,
      listingTrends,
    ] = await Promise.all([
      db.collection("users").countDocuments(),
      db.collection("users").countDocuments({ role: "seller" }),
      db.collection("users").countDocuments({ sellerStatus: "pending" }),
      db.collection("users").countDocuments({ sellerStatus: "approved" }),
      db.collection("listings").find({}, { projection: { status: 1 } }).toArray(),
      db.collection("orders").countDocuments(),
      db
        .collection("orders")
        .aggregate([
          { $match: { paymentStatus: "paid" } },
          {
            $group: {
              _id: null,
              totalRevenue: {
                $sum: { $ifNull: ["$totalPrice", { $ifNull: ["$amount", 0] }] },
              },
              completedSales: {
                $sum: {
                  $cond: [
                    {
                      $in: [
                        { $toLower: { $ifNull: ["$status", ""] } },
                        ["delivered", "completed"],
                      ],
                    },
                    1,
                    0,
                  ],
                },
              },
              completedRevenue: {
                $sum: {
                  $cond: [
                    {
                      $in: [
                        { $toLower: { $ifNull: ["$status", ""] } },
                        ["delivered", "completed"],
                      ],
                    },
                    { $ifNull: ["$totalPrice", { $ifNull: ["$amount", 0] }] },
                    0,
                  ],
                },
              },
            },
          },
        ])
        .toArray(),
      db
        .collection("orders")
        .aggregate([
          {
            $group: {
              _id: {
                $dateToString: {
                  format: "%Y-%m",
                  date: { $ifNull: ["$createdAt", new Date()] },
                },
              },
              orders: { $sum: 1 },
            },
          },
          { $sort: { _id: -1 } },
          { $limit: 6 },
        ])
        .toArray(),
      db
        .collection("listings")
        .aggregate([
          {
            $group: {
              _id: {
                $dateToString: {
                  format: "%Y-%m",
                  date: { $ifNull: ["$createdAt", new Date()] },
                },
              },
              listings: { $sum: 1 },
            },
          },
          { $sort: { _id: -1 } },
          { $limit: 6 },
        ])
        .toArray(),
    ]);

    const trendMap = new Map();
    for (const row of listingTrends) {
      if (!row?._id) continue;
      trendMap.set(row._id, {
        month: row._id,
        listings: Number(row.listings || 0),
        orders: 0,
      });
    }
    for (const row of orderTrends) {
      if (!row?._id) continue;
      const existing = trendMap.get(row._id) || {
        month: row._id,
        listings: 0,
        orders: 0,
      };
      existing.orders = Number(row.orders || 0);
      trendMap.set(row._id, existing);
    }

    const monthlyTrends = Array.from(trendMap.values())
      .sort((a, b) => b.month.localeCompare(a.month))
      .slice(0, 6);

    const activeListings = listingsDocs.filter(
      (l) => l.status === "active" || l.status === "approved"
    ).length;
    const pendingListings = listingsDocs.filter((l) => l.status === "pending").length;
    const soldListings = listingsDocs.filter((l) => l.status === "sold").length;

    return res.status(200).json({
      stats: {
        totalUsers,
        totalSellers,
        pendingSellers,
        approvedSellers,
        totalListings: listingsDocs.length,
        activeListings,
        pendingListings,
        soldListings,
        totalOrders,
        completedSales: Number(revenueAgg[0]?.completedSales || 0),
        completedRevenue: Number(revenueAgg[0]?.completedRevenue || 0),
        totalRevenue: Number(revenueAgg[0]?.totalRevenue || 0),
        monthlyTrends,
      },
    });
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Failed to load admin stats", error: err.message });
  }
});

app.get("/api/admin/transactions", verifyBetterAuth, verifyAdmin, async (req, res) => {
  try {
    const db = req.app.locals.db || req.db;
    if (!db) {
      return res.status(503).json({ message: "Database connection unavailable" });
    }

    const [payments, paidOrders] = await Promise.all([
      db.collection("payments").find({}).sort({ createdAt: -1 }).toArray(),
      db
        .collection("orders")
        .find({ paymentStatus: "paid" })
        .sort({ paidAt: -1, createdAt: -1 })
        .toArray(),
    ]);

    const seenKeys = new Set();
    const transactions = [];

    for (const p of payments) {
      const key = String(p.orderId || p.transactionId || p._id);
      seenKeys.add(key);
      transactions.push(p);
    }

    for (const o of paidOrders) {
      const orderKey = String(o._id);
      const txKey = String(o.transactionId || o.stripeSessionId || "");
      if (seenKeys.has(orderKey) || (txKey && seenKeys.has(txKey))) {
        continue;
      }
      seenKeys.add(orderKey);
      transactions.push({
        _id: o._id,
        orderId: o._id,
        transactionId: o.transactionId || o.stripeSessionId || String(o._id),
        buyerName: o.buyerName || o.buyerEmail || "Buyer",
        sellerName: o.sellerName || o.sellerEmail || "Seller",
        method: o.paymentMethod || "stripe",
        gateway: "stripe",
        amount: Number(o.totalPrice ?? o.amount ?? 0),
        status: o.paymentStatus || "paid",
        createdAt: o.paidAt || o.createdAt,
      });
    }

    transactions.sort(
      (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
    );

    return res.status(200).json({ transactions });
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Failed to load transactions", error: err.message });
  }
});

app.use("/api/listings", listingRoutes);
app.use("/api/listings", featureListingRoute);
app.use(
  "/api/admin/listings",
  verifyBetterAuth,
  verifyAdmin,
  (req, res, next) => {
    if (!req.query.status) {
      req.query.status = "all";
    }
    if (req.method === "PATCH") {
      req.url = req.url.replace(/\/(status|feature)(?=\?|$)/, "");
    }
    return listingRoutes(req, res, next);
  }
);
app.use("/api/admin", adminRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/reviews", reviewRoutes);
app.use("/api/users", userRoutes);
app.use("/api/auth", userRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/wishlist", wishlistRoutes);
app.use("/api/messages", messagesRoute);
app.use("/api/ai", aiRoutes);
app.use("/api/analytics", analyticsRoutes);

app.use((req, res) => {
  res.status(404).json({
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err?.message === "Not allowed by CORS" ? 403 : err?.status || 500;
  return res.status(status).json({
    message: err?.message || "Internal server error",
  });
});

export default app;