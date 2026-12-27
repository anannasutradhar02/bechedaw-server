import express from "express";
import { verifyAdmin } from "../../middleware/verifyAdmin.js";
import { verifyBetterAuth } from "../../middleware/verifyBetterAuth.js";

const router = express.Router();

router.get("/admin-overview", verifyBetterAuth, verifyAdmin, async (req, res) => {
  try {
    const db = req.db;

    const [
      totalUsers,
      totalSellers,
      pendingSellerRequests,
      totalListings,
      totalOrders,
      revenueResult,
      ordersByStatus,
    ] = await Promise.all([
      db.collection("users").countDocuments(),
      db.collection("users").countDocuments({ role: "seller" }),
      db.collection("users").countDocuments({ sellerStatus: "pending" }),
      db.collection("listings").countDocuments(),
      db.collection("orders").countDocuments(),
      db
        .collection("orders")
        .aggregate([
          { $match: { paymentStatus: "paid" } },
          { $group: { _id: null, totalRevenue: { $sum: "$totalPrice" } } },
        ])
        .toArray(),
      db
        .collection("orders")
        .aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }])
        .toArray(),
    ]);

    return res.status(200).json({
      totalUsers,
      totalSellers,
      pendingSellerRequests,
      totalListings,
      totalOrders,
      totalRevenue: revenueResult[0]?.totalRevenue || 0,
      ordersByStatus,
    });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to load admin analytics", error: error.message });
  }
});

router.get("/seller-overview", verifyBetterAuth, async (req, res) => {
  try {
    const sellerId = String(req.user?.id || req.user?.sub);
    const db = req.db;

    const [myListingsCount, myOrdersStats] = await Promise.all([
      db.collection("listings").countDocuments({ sellerId }),
      db
        .collection("orders")
        .aggregate([
          { $match: { sellerId } },
          {
            $group: {
              _id: null,
              totalOrders: { $sum: 1 },
              totalSales: {
                $sum: {
                  $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$totalPrice", 0],
                },
              },
            },
          },
        ])
        .toArray(),
    ]);

    return res.status(200).json({
      myListingsCount,
      totalOrders: myOrdersStats[0]?.totalOrders || 0,
      totalSales: myOrdersStats[0]?.totalSales || 0,
    });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to load seller analytics", error: error.message });
  }
});

export default router;