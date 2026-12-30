import express from "express";
import { ObjectId } from "mongodb";
import { verifyAdmin } from "../../middleware/verifyAdmin.js";
import { verifyBetterAuth } from "../../middleware/verifyBetterAuth.js";

const router = express.Router();

const getDb = (req) => req.db || req.app?.locals?.db;

function normalizeId(value) {
  if (!value) return "";
  if (typeof value === "object" && value._bsontype === "ObjectId") {
    return value.toString();
  }
  return String(value).trim();
}

function buildIdVariants(value) {
  const raw = normalizeId(value);
  if (!raw) return [];
  return ObjectId.isValid(raw) ? [raw, new ObjectId(raw)] : [raw];
}

function mergeMonthlySeries(primaryRows, secondaryRows, primaryKey, secondaryKey) {
  const map = new Map();

  for (const row of primaryRows || []) {
    if (!row?._id) continue;
    map.set(row._id, {
      month: row._id,
      [primaryKey]: Number(row[primaryKey] || 0),
      [secondaryKey]: 0,
    });
  }

  for (const row of secondaryRows || []) {
    if (!row?._id) continue;
    const current = map.get(row._id) || {
      month: row._id,
      [primaryKey]: 0,
      [secondaryKey]: 0,
    };
    current[secondaryKey] = Number(row[secondaryKey] || 0);
    map.set(row._id, current);
  }

  return Array.from(map.values())
    .sort((a, b) => b.month.localeCompare(a.month))
    .slice(0, 6);
}

// Admin Dashboard Aggregation
router.get("/admin-overview", verifyBetterAuth, verifyAdmin, async (req, res) => {
  try {
    const db = getDb(req);
    if (!db) {
      return res.status(503).json({ message: "Database connection unavailable" });
    }

    const [
      totalUsers,
      totalSellers,
      pendingSellerRequests,
      approvedSellers,
      sellerApprovalTrends,
      listingStatusDist,
      popularCategories,
      orderMetrics,
      monthlyRevenue,
      monthlyOrders,
      ordersByStatus,
    ] = await Promise.all([
      db.collection("users").countDocuments(),
      db.collection("users").countDocuments({ role: "seller" }),
      db.collection("users").countDocuments({ sellerStatus: "pending" }),
      db.collection("users").countDocuments({ sellerStatus: "approved" }),
      db
        .collection("users")
        .aggregate([
          {
            $match: {
              sellerStatus: { $in: ["pending", "approved", "rejected"] },
            },
          },
          {
            $group: {
              _id: {
                month: {
                  $dateToString: {
                    format: "%Y-%m",
                    date: { $ifNull: ["$updatedAt", "$createdAt"] },
                  },
                },
                status: "$sellerStatus",
              },
              count: { $sum: 1 },
            },
          },
          { $sort: { "_id.month": -1 } },
          { $limit: 18 },
        ])
        .toArray(),
      db
        .collection("listings")
        .aggregate([
          {
            $group: {
              _id: { $toLower: { $ifNull: ["$status", "pending"] } },
              count: { $sum: 1 },
            },
          },
          { $project: { _id: 0, status: "$_id", count: 1 } },
          { $sort: { count: -1 } },
        ])
        .toArray(),
      db
        .collection("listings")
        .aggregate([
          {
            $group: {
              _id: { $toLower: { $ifNull: ["$category", "uncategorized"] } },
              listingCount: { $sum: 1 },
              totalViews: { $sum: { $ifNull: ["$views", 0] } },
            },
          },
          {
            $lookup: {
              from: "categories",
              let: { catKey: "$_id" },
              pipeline: [
                {
                  $match: {
                    $expr: {
                      $or: [
                        { $eq: [{ $toLower: { $ifNull: ["$slug", ""] } }, "$$catKey"] },
                        { $eq: [{ $toLower: { $ifNull: ["$name", ""] } }, "$$catKey"] },
                      ],
                    },
                  },
                },
                { $limit: 1 },
              ],
              as: "categoryDoc",
            },
          },
          {
            $project: {
              _id: 0,
              category: {
                $ifNull: [{ $arrayElemAt: ["$categoryDoc.name", 0] }, "$_id"],
              },
              listingCount: 1,
              totalViews: 1,
            },
          },
          { $sort: { listingCount: -1 } },
          { $limit: 8 },
        ])
        .toArray(),
      db
        .collection("orders")
        .aggregate([
          {
            $facet: {
              totals: [
                {
                  $group: {
                    _id: null,
                    totalOrders: { $sum: 1 },
                    totalRevenue: {
                      $sum: {
                        $cond: [
                          { $eq: ["$paymentStatus", "paid"] },
                          { $ifNull: ["$totalPrice", { $ifNull: ["$amount", 0] }] },
                          0,
                        ],
                      },
                    },
                  },
                },
              ],
            },
          },
        ])
        .toArray(),
      db
        .collection("orders")
        .aggregate([
          { $match: { paymentStatus: "paid" } },
          {
            $group: {
              _id: {
                $dateToString: {
                  format: "%Y-%m",
                  date: { $ifNull: ["$paidAt", "$createdAt"] },
                },
              },
              revenue: {
                $sum: { $ifNull: ["$totalPrice", { $ifNull: ["$amount", 0] }] },
              },
            },
          },
          { $sort: { _id: -1 } },
          { $limit: 6 },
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
        .collection("orders")
        .aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }])
        .toArray(),
    ]);

    const orderTotals = orderMetrics[0]?.totals?.[0] || {
      totalOrders: 0,
      totalRevenue: 0,
    };

    const statusMap = new Map(
      listingStatusDist.map((item) => [item.status, Number(item.count || 0)])
    );
    const activeListings =
      (statusMap.get("active") || 0) + (statusMap.get("approved") || 0);
    const pendingListings = statusMap.get("pending") || 0;
    const soldListings = statusMap.get("sold") || 0;

    return res.status(200).json({
      totalUsers,
      totalSellers,
      pendingSellerRequests,
      approvedSellers,
      totalListings: listingStatusDist.reduce((acc, i) => acc + Number(i.count || 0), 0),
      activeListings,
      pendingListings,
      soldListings,
      totalOrders: Number(orderTotals.totalOrders || 0),
      totalRevenue: Number(orderTotals.totalRevenue || 0),
      listingStatusDistribution: listingStatusDist,
      popularCategories,
      monthlyRevenueTrends: mergeMonthlySeries(
        monthlyRevenue,
        monthlyOrders,
        "revenue",
        "orders"
      ),
      sellerApprovalTrends,
      ordersByStatus,
    });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to load admin analytics", error: error.message });
  }
});

// Seller Dashboard Aggregation
router.get("/seller-overview", verifyBetterAuth, async (req, res) => {
  try {
    const db = getDb(req);
    if (!db) {
      return res.status(503).json({ message: "Database connection unavailable" });
    }

    const sellerId = normalizeId(req.user?.id || req.user?.sub || req.user?._id);
    const sellerEmail = String(req.user?.email || "").trim().toLowerCase();
    const idVariants = buildIdVariants(sellerId);

    const listingOr = [];
    if (idVariants.length > 0) {
      listingOr.push({ sellerId: { $in: idVariants } }, { userId: { $in: idVariants } });
    }
    if (sellerEmail) {
      listingOr.push({ sellerEmail });
    }
    const listingFilter = listingOr.length > 0 ? { $or: listingOr } : { _id: null };

    const orderOr = [];
    if (idVariants.length > 0) {
      orderOr.push({ sellerId: { $in: idVariants } });
    }
    if (sellerEmail) {
      orderOr.push({ sellerEmail });
    }
    const orderFilter = orderOr.length > 0 ? { $or: orderOr } : { _id: null };

    const [listingStats, orderStats, monthlySales] = await Promise.all([
      db
        .collection("listings")
        .aggregate([
          { $match: listingFilter },
          {
            $facet: {
              total: [{ $count: "count" }],
              byStatus: [
                {
                  $group: {
                    _id: { $toLower: { $ifNull: ["$status", "pending"] } },
                    count: { $sum: 1 },
                  },
                },
                { $project: { _id: 0, status: "$_id", count: 1 } },
              ],
            },
          },
        ])
        .toArray(),
      db
        .collection("orders")
        .aggregate([
          { $match: orderFilter },
          {
            $group: {
              _id: null,
              totalOrders: { $sum: 1 },
              totalSales: {
                $sum: {
                  $cond: [
                    { $eq: ["$paymentStatus", "paid"] },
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
          { $match: { $and: [orderFilter, { paymentStatus: "paid" }] } },
          {
            $group: {
              _id: {
                $dateToString: {
                  format: "%Y-%m",
                  date: { $ifNull: ["$paidAt", "$createdAt"] },
                },
              },
              revenue: {
                $sum: { $ifNull: ["$totalPrice", { $ifNull: ["$amount", 0] }] },
              },
              orders: { $sum: 1 },
            },
          },
          { $sort: { _id: -1 } },
          { $limit: 6 },
          { $project: { _id: 0, month: "$_id", revenue: 1, orders: 1 } },
        ])
        .toArray(),
    ]);

    const statusDist = listingStats[0]?.byStatus || [];
    const statusMap = new Map(statusDist.map((s) => [s.status, Number(s.count || 0)]));

    return res.status(200).json({
      myListingsCount: Number(listingStats[0]?.total?.[0]?.count || 0),
      activeListings: (statusMap.get("active") || 0) + (statusMap.get("approved") || 0),
      pendingListings: statusMap.get("pending") || 0,
      soldListings: statusMap.get("sold") || 0,
      listingStatusDistribution: statusDist,
      totalOrders: Number(orderStats[0]?.totalOrders || 0),
      totalSales: Number(orderStats[0]?.totalSales || 0),
      monthlyRevenueTrends: monthlySales,
    });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to load seller analytics", error: error.message });
  }
});

// Buyer / User Dashboard Aggregation
router.get("/user-overview", verifyBetterAuth, async (req, res) => {
  try {
    const db = getDb(req);
    if (!db) {
      return res.status(503).json({ message: "Database connection unavailable" });
    }

    const userId = normalizeId(req.user?.id || req.user?.sub || req.user?._id);
    const userEmail = String(req.user?.email || "").trim().toLowerCase();
    const idVariants = buildIdVariants(userId);

    const buyerOr = [];
    if (idVariants.length > 0) buyerOr.push({ buyerId: { $in: idVariants } });
    if (userEmail) buyerOr.push({ buyerEmail });
    const buyerFilter = buyerOr.length > 0 ? { $or: buyerOr } : { _id: null };

    const [orderAgg, wishlistCount] = await Promise.all([
      db
        .collection("orders")
        .aggregate([
          { $match: buyerFilter },
          {
            $group: {
              _id: null,
              totalOrders: { $sum: 1 },
              totalSpent: {
                $sum: {
                  $cond: [
                    { $eq: ["$paymentStatus", "paid"] },
                    { $ifNull: ["$totalPrice", { $ifNull: ["$amount", 0] }] },
                    0,
                  ],
                },
              },
              deliveredOrders: {
                $sum: {
                  $cond: [{ $in: ["$status", ["delivered", "completed"]] }, 1, 0],
                },
              },
            },
          },
        ])
        .toArray(),
      db.collection("wishlist").countDocuments(
        idVariants.length > 0
          ? { $or: [{ userId: { $in: idVariants } }, ...(userEmail ? [{ userEmail }] : [])] }
          : { userEmail: userEmail || "__none__" }
      ),
    ]);

    const summary = orderAgg[0] || {
      totalOrders: 0,
      totalSpent: 0,
      deliveredOrders: 0,
    };

    return res.status(200).json({
      totalOrders: Number(summary.totalOrders || 0),
      totalSpent: Number(summary.totalSpent || 0),
      deliveredOrders: Number(summary.deliveredOrders || 0),
      wishlistCount,
    });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to load user analytics", error: error.message });
  }
});

export default router;