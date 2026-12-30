import express from "express";
import { ObjectId } from "mongodb";
import { mailTemplates, sendBechedawEmail } from "../../config/emailService.js";
import { verifyAdmin } from "../../middleware/verifyAdmin.js";
import { verifyBetterAuth } from "../../middleware/verifyBetterAuth.js";
import { verifySeller } from "../../middleware/verifySeller.js";
import { validateListingPayload } from "../../middleware/validateListing.js";
import { notifyWishlistPriceDrop } from "../wishlist/alerts.js";

const router = express.Router();

const getDb = (req) => req.db || req.app?.locals?.db;

function normalizeId(value) {
  if (!value) return "";
  if (typeof value === "object" && value._bsontype === "ObjectId") {
    return value.toString();
  }
  return String(value).trim();
}

function buildObjectIdFilter(id) {
  if (ObjectId.isValid(id)) {
    return { _id: new ObjectId(id) };
  }
  return { _id: id };
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isOwnerOrAdmin(listing, user) {
  if (!user) return false;
  if (user.role === "admin") return true;

  const userId = normalizeId(user.id || user.sub || user._id);
  const userEmail = String(user.email || "").trim().toLowerCase();

  const ownerId = normalizeId(listing.sellerId || listing.userId);
  const ownerEmail = String(listing.sellerEmail || "").trim().toLowerCase();

  const idMatch = Boolean(userId && ownerId && userId === ownerId);
  const emailMatch = Boolean(userEmail && ownerEmail && userEmail === ownerEmail);
  return idMatch || emailMatch;
}

// Public & Admin listings list with MongoDB filtering, sorting, and pagination
router.get("/", async (req, res) => {
  try {
    const db = getDb(req);
    if (!db) {
      return res.status(503).json({ message: "Database connection unavailable" });
    }

    const rawStatus = String(req.query.status || "active").trim().toLowerCase();
    const includeAll =
      String(req.query.includeAll || "").trim().toLowerCase() === "true";
    const includeSold =
      String(req.query.includeSold || "").trim().toLowerCase() === "true";
    const category = String(req.query.category || "").trim();
    const search = String(req.query.q || req.query.search || "").trim();
    const condition = String(req.query.condition || "").trim().toLowerCase();
    const location = String(req.query.location || "").trim();
    const featured = String(req.query.featured || "").trim().toLowerCase();
    const sortParam = String(req.query.sort || "newest").trim().toLowerCase();

    const minPriceRaw = req.query.minPrice;
    const maxPriceRaw = req.query.maxPrice;

    const filter = {};
    if (!includeAll && rawStatus && rawStatus !== "all") {
      if (rawStatus === "active" || rawStatus === "approved") {
        filter.status = includeSold
          ? { $in: ["active", "approved", "sold"] }
          : { $in: ["active", "approved"] };
      } else {
        filter.status = rawStatus;
      }
    }

    if (category && category.toLowerCase() !== "all") {
      filter.category = new RegExp(`^${escapeRegex(category)}$`, "i");
    }

    if (condition && condition !== "all") {
      filter.condition = condition;
    }

    if (location && location.toLowerCase() !== "all") {
      filter.location = new RegExp(escapeRegex(location), "i");
    }

    if (featured === "true") {
      filter.isFeatured = true;
    }

    const priceFilter = {};
    if (minPriceRaw !== undefined && minPriceRaw !== "") {
      const minPrice = Number(minPriceRaw);
      if (Number.isFinite(minPrice) && minPrice >= 0) {
        priceFilter.$gte = minPrice;
      }
    }
    if (maxPriceRaw !== undefined && maxPriceRaw !== "") {
      const maxPrice = Number(maxPriceRaw);
      if (Number.isFinite(maxPrice) && maxPrice >= 0) {
        priceFilter.$lte = maxPrice;
      }
    }
    if (Object.keys(priceFilter).length > 0) {
      filter.price = priceFilter;
    }

    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");
      filter.$or = [{ title: regex }, { description: regex }];
    }

    let sort = { createdAt: -1 };
    if (sortParam === "featured") sort = { isFeatured: -1, createdAt: -1 };
    if (sortParam === "price_asc") sort = { price: 1, createdAt: -1 };
    if (sortParam === "price_desc") sort = { price: -1, createdAt: -1 };
    if (sortParam === "views" || sortParam === "popular") {
      sort = { views: -1, createdAt: -1 };
    }

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 12));
    const skip = (page - 1) * limit;

    const [listings, totalCount] = await Promise.all([
      db.collection("listings").find(filter).sort(sort).skip(skip).limit(limit).toArray(),
      db.collection("listings").countDocuments(filter),
    ]);

    const totalPages = Math.max(1, Math.ceil(totalCount / limit));

    return res.status(200).json({
      listings,
      pagination: {
        page,
        limit,
        totalCount,
        totalPages,
        hasNextPage: page < totalPages,
        hasPrevPage: page > 1,
      },
    });
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Failed to load listings", error: err.message });
  }
});

// Seller/Authenticated user's own listings
router.get("/mine", verifyBetterAuth, async (req, res) => {
  try {
    const db = getDb(req);
    if (!db) {
      return res.status(503).json({ message: "Database connection unavailable" });
    }

    const userId = normalizeId(req.user?.id || req.user?.sub || req.user?._id);
    const userEmail = String(req.user?.email || "").trim().toLowerCase();

    const conditions = [];
    if (userId) {
      conditions.push({ sellerId: userId }, { userId });
      if (ObjectId.isValid(userId)) {
        const oid = new ObjectId(userId);
        conditions.push({ sellerId: oid }, { userId: oid });
      }
    }
    if (userEmail) {
      conditions.push({ sellerEmail: userEmail });
    }

    if (conditions.length === 0) {
      return res.status(200).json({ listings: [] });
    }

    const listings = await db
      .collection("listings")
      .find({ $or: conditions })
      .sort({ createdAt: -1 })
      .toArray();

    return res.status(200).json({ listings });
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Failed to fetch your listings", error: err.message });
  }
});

// Single listing by ID + popularity view counter
router.get("/:id", async (req, res) => {
  try {
    const db = getDb(req);
    if (!db) {
      return res.status(503).json({ message: "Database connection unavailable" });
    }

    const filter = buildObjectIdFilter(req.params.id);
    const listing = await db.collection("listings").findOneAndUpdate(
      filter,
      { $inc: { views: 1 } },
      { returnDocument: "after" }
    );

    if (!listing) {
      return res.status(404).json({ message: "Listing not found" });
    }

    return res.status(200).json({ listing });
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Failed to load listing", error: err.message });
  }
});

// Create listing (approved seller or admin + server-side validation)
router.post(
  "/",
  verifyBetterAuth,
  verifySeller,
  validateListingPayload,
  async (req, res) => {
    try {
      const db = getDb(req);
      if (!db) {
        return res.status(503).json({ message: "Database connection unavailable" });
      }

      const userId = normalizeId(req.user?.id || req.user?.sub || req.user?._id);
      const userEmail = String(req.user?.email || "").trim().toLowerCase();
      const sellerName =
        String(req.body?.sellerName || req.user?.name || "").trim() || "Seller";

      const condition = String(req.body?.condition || "used").trim().toLowerCase();
      const location = String(req.body?.location || "").trim();
      const description = String(req.body?.description || "").trim();

      const doc = {
        title: req.body.title,
        category: req.body.category,
        price: req.body.price,
        images: req.body.images,
        image: req.body.images[0],
        condition,
        location,
        description,
        views: 0,
        sellerId: userId,
        userId,
        sellerEmail: userEmail,
        sellerName,
        status: "pending",
        isApproved: false,
        isFeatured: false,
        isSold: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const result = await db.collection("listings").insertOne(doc);
      return res.status(201).json({
        message: "Listing created and pending admin approval",
        listingId: result.insertedId,
        listing: { _id: result.insertedId, ...doc },
      });
    } catch (err) {
      return res
        .status(500)
        .json({ message: "Failed to create listing", error: err.message });
    }
  }
);

// Update listing (owner or admin)
router.patch("/:id", verifyBetterAuth, async (req, res) => {
  try {
    const db = getDb(req);
    if (!db) {
      return res.status(503).json({ message: "Database connection unavailable" });
    }

    const filter = buildObjectIdFilter(req.params.id);
    const existing = await db.collection("listings").findOne(filter);
    if (!existing) {
      return res.status(404).json({ message: "Listing not found" });
    }

    const isAdmin = req.user?.role === "admin";
    if (!isOwnerOrAdmin(existing, req.user)) {
      return res.status(403).json({ message: "Not authorized to update this listing" });
    }

    const updates = { updatedAt: new Date() };

    if (req.body?.title !== undefined) {
      const title = String(req.body.title || "").trim();
      if (title.length < 3) {
        return res.status(400).json({ message: "Title must be at least 3 characters" });
      }
      updates.title = title;
    }

    if (req.body?.category !== undefined) {
      const category = String(req.body.category || "").trim();
      if (!category) {
        return res.status(400).json({ message: "Category is required" });
      }
      updates.category = category;
    }

    if (req.body?.price !== undefined) {
      const price = Number(req.body.price);
      if (!Number.isFinite(price) || price <= 0) {
        return res.status(400).json({ message: "Price must be greater than 0" });
      }
      updates.price = price;
    }

    if (req.body?.images !== undefined || req.body?.image !== undefined) {
      const images = Array.isArray(req.body?.images)
        ? req.body.images.map((u) => String(u || "").trim()).filter(Boolean)
        : req.body?.image
          ? [String(req.body.image).trim()]
          : [];
      if (images.length === 0) {
        return res.status(400).json({ message: "At least one image is required" });
      }
      updates.images = images;
      updates.image = images[0];
    }

    if (req.body?.condition !== undefined) {
      updates.condition = String(req.body.condition || "").trim().toLowerCase();
    }
    if (req.body?.location !== undefined) {
      updates.location = String(req.body.location || "").trim();
    }
    if (req.body?.description !== undefined) {
      updates.description = String(req.body.description || "").trim();
    }

    if (req.body?.isFeatured !== undefined && isAdmin) {
      updates.isFeatured = Boolean(req.body.isFeatured);
    }

    if (req.body?.status !== undefined) {
      const rawNextStatus = String(req.body.status || "").trim().toLowerCase();
      const allowedStatuses = [
        "pending",
        "approved",
        "active",
        "inactive",
        "rejected",
        "sold",
      ];
      if (!allowedStatuses.includes(rawNextStatus)) {
        return res.status(400).json({ message: "Invalid listing status" });
      }

      const currentStatus = String(existing.status || "pending").toLowerCase();
      const canSellerToggle =
        (currentStatus === "active" ||
          currentStatus === "approved" ||
          currentStatus === "inactive") &&
        (rawNextStatus === "active" || rawNextStatus === "inactive");

      if (!isAdmin && rawNextStatus !== "sold" && !canSellerToggle) {
        return res
          .status(403)
          .json({ message: "Only admin can approve or reject listings" });
      }

      if (rawNextStatus === "approved") {
        updates.status = "active";
        updates.isApproved = true;
        updates.isSold = false;
        updates.approvedAt = existing.approvedAt || new Date();
      } else {
        updates.status = rawNextStatus;
        if (rawNextStatus === "sold") {
          updates.isSold = true;
          updates.soldAt = existing.soldAt || new Date();
        } else if (rawNextStatus === "active") {
          updates.isApproved = true;
          updates.isSold = false;
          if (!existing.approvedAt) updates.approvedAt = new Date();
        }
      }

      if (req.body?.rejectionReason !== undefined) {
        updates.rejectionReason = String(req.body.rejectionReason || "").trim();
      }
    }

    const updated = await db
      .collection("listings")
      .findOneAndUpdate(filter, { $set: updates }, { returnDocument: "after" });

    if (
      updated &&
      updates.price !== undefined &&
      Number(updates.price) < Number(existing.price)
    ) {
      notifyWishlistPriceDrop(db, updated, existing.price, updates.price).catch(() => {});
    }

    return res.status(200).json({
      message: "Listing updated",
      listing: updated,
    });
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Failed to update listing", error: err.message });
  }
});

// Admin status endpoint (approve -> active directly)
router.patch("/:id/status", verifyBetterAuth, verifyAdmin, async (req, res) => {
  try {
    const db = getDb(req);
    const rawNextStatus = String(req.body?.status || "").trim().toLowerCase();
    const allowed = [
      "pending",
      "approved",
      "active",
      "inactive",
      "rejected",
      "sold",
    ];
    if (!allowed.includes(rawNextStatus)) {
      return res.status(400).json({ message: "Invalid status" });
    }

    const persistedStatus = rawNextStatus === "approved" ? "active" : rawNextStatus;

    const updates = {
      status: persistedStatus,
      updatedAt: new Date(),
    };

    if (persistedStatus === "sold") {
      updates.isSold = true;
      updates.soldAt = new Date();
    } else if (rawNextStatus === "approved" || rawNextStatus === "active") {
      updates.isApproved = true;
      updates.isSold = false;
      updates.approvedAt = new Date();
    }

    if (req.body?.rejectionReason !== undefined) {
      updates.rejectionReason = String(req.body.rejectionReason || "").trim();
    }

    const updated = await db
      .collection("listings")
      .findOneAndUpdate(
        buildObjectIdFilter(req.params.id),
        { $set: updates },
        { returnDocument: "after" }
      );

    if (!updated) {
      return res.status(404).json({ message: "Listing not found" });
    }

    if (
      (rawNextStatus === "approved" ||
        rawNextStatus === "active" ||
        rawNextStatus === "rejected") &&
      updated.sellerEmail
    ) {
      const emailStatus = rawNextStatus === "rejected" ? "rejected" : "approved";
      sendBechedawEmail(
        mailTemplates.listingDecision({
          sellerEmail: updated.sellerEmail,
          title: updated.title,
          status: emailStatus,
          reason: updates.rejectionReason,
        })
      ).catch(() => {});
    }

    return res.status(200).json({ message: "Listing status updated", listing: updated });
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Failed to update listing status", error: err.message });
  }
});

// Seller/Admin toggle between active and inactive for approved listings
router.patch("/:id/toggle-active", verifyBetterAuth, async (req, res) => {
  try {
    const db = getDb(req);
    if (!db) {
      return res.status(503).json({ message: "Database connection unavailable" });
    }

    const filter = buildObjectIdFilter(req.params.id);
    const existing = await db.collection("listings").findOne(filter);
    if (!existing) {
      return res.status(404).json({ message: "Listing not found" });
    }

    if (!isOwnerOrAdmin(existing, req.user)) {
      return res
        .status(403)
        .json({ message: "Not authorized to update this listing" });
    }

    const currentStatus = String(existing.status || "pending").toLowerCase();
    if (
      currentStatus !== "active" &&
      currentStatus !== "approved" &&
      currentStatus !== "inactive"
    ) {
      return res.status(400).json({
        message: "Only active or inactive listings can be toggled.",
      });
    }

    const nextStatus = currentStatus === "inactive" ? "active" : "inactive";

    const updated = await db.collection("listings").findOneAndUpdate(
      filter,
      {
        $set: {
          status: nextStatus,
          isApproved: true,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" }
    );

    return res.status(200).json({
      message:
        nextStatus === "inactive"
          ? "Listing set to inactive."
          : "Listing is now active.",
      listing: updated,
    });
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Failed to toggle listing status", error: err.message });
  }
});

router.patch("/:id/feature", verifyBetterAuth, verifyAdmin, async (req, res) => {
  try {
    const db = getDb(req);
    const isFeatured = Boolean(req.body?.isFeatured);

    const updated = await db
      .collection("listings")
      .findOneAndUpdate(
        buildObjectIdFilter(req.params.id),
        { $set: { isFeatured, updatedAt: new Date() } },
        { returnDocument: "after" }
      );

    if (!updated) {
      return res.status(404).json({ message: "Listing not found" });
    }

    return res.status(200).json({ message: "Listing feature updated", listing: updated });
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Failed to feature listing", error: err.message });
  }
});

// Delete listing (owner or admin)
router.delete("/:id", verifyBetterAuth, async (req, res) => {
  try {
    const db = getDb(req);
    if (!db) {
      return res.status(503).json({ message: "Database connection unavailable" });
    }

    const filter = buildObjectIdFilter(req.params.id);
    const existing = await db.collection("listings").findOne(filter);
    if (!existing) {
      return res.status(404).json({ message: "Listing not found" });
    }

    if (!isOwnerOrAdmin(existing, req.user)) {
      return res.status(403).json({ message: "Not authorized to delete this listing" });
    }

    await db.collection("listings").deleteOne(filter);
    return res.status(200).json({ message: "Listing deleted successfully" });
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Failed to delete listing", error: err.message });
  }
});

export default router;