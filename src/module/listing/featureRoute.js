import express from "express";
import { ObjectId } from "mongodb";
import { verifyBetterAuth } from "../../middleware/verifyBetterAuth.js";

const router = express.Router();
const getDb = (req) => req.db || req.app?.locals?.db;

function buildIdFilter(id) {
  return ObjectId.isValid(id) ? { _id: new ObjectId(id) } : { _id: id };
}

router.post("/:id/promote", verifyBetterAuth, async (req, res) => {
  try {
    const db = getDb(req);
    if (!db) {
      return res.status(503).json({ message: "Database connection unavailable" });
    }

    const filter = buildIdFilter(req.params.id);
    const listing = await db.collection("listings").findOne(filter);
    if (!listing) {
      return res.status(404).json({ message: "Listing not found" });
    }

    const userId = String(req.user?.id || req.user?.sub || req.user?._id || "");
    const userEmail = String(req.user?.email || "").toLowerCase();
    const isAdmin = req.user?.role === "admin";
    const isOwner =
      (userId && String(listing.sellerId || listing.userId) === userId) ||
      (userEmail && String(listing.sellerEmail || "").toLowerCase() === userEmail);

    if (!isAdmin && !isOwner) {
      return res.status(403).json({ message: "Not authorized to promote this listing" });
    }

    const days = Math.min(30, Math.max(1, Number(req.body?.durationDays) || 7));
    const featuredUntil = new Date(Date.now() + days * 24 * 60 * 60 * 1000);

    const updated = await db.collection("listings").findOneAndUpdate(
      filter,
      {
        $set: {
          isFeatured: true,
          featuredUntil,
          featuredBy: userEmail || userId,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" }
    );

    return res.status(200).json({
      message: `Listing featured for ${days} days`,
      listing: updated,
    });
  } catch (err) {
    return res.status(500).json({ message: "Failed to promote listing", error: err.message });
  }
});

export default router;