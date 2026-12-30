import express from "express";
import { ObjectId } from "mongodb";
import { mailTemplates, sendBechedawEmail } from "../../config/emailService.js";
import { verifyAdmin } from "../../middleware/verifyAdmin.js";
import { verifyBetterAuth } from "../../middleware/verifyBetterAuth.js";

const router = express.Router();
router.use(verifyBetterAuth, verifyAdmin);

const getDb = (req) => req.db || req.app?.locals?.db;

function toObjectIdFilter(id) {
  return ObjectId.isValid(id) ? { _id: new ObjectId(id) } : { _id: id };
}

function slugifyCategory(name) {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// Users management
router.get("/users", async (req, res) => {
  try {
    const db = getDb(req);
    if (!db) return res.status(503).json({ message: "Database unavailable" });

    const users = await db
      .collection("users")
      .find({}, { projection: { passwordHash: 0 } })
      .sort({ createdAt: -1 })
      .toArray();

    return res.status(200).json({ users });
  } catch (err) {
    return res.status(500).json({ message: "Failed to fetch users", error: err.message });
  }
});

router.patch("/users/:id/ban", async (req, res) => {
  try {
    const db = getDb(req);
    const result = await db.collection("users").findOneAndUpdate(
      toObjectIdFilter(req.params.id),
      { $set: { isBanned: true, updatedAt: new Date() } },
      { returnDocument: "after", projection: { passwordHash: 0 } }
    );
    if (!result) return res.status(404).json({ message: "User not found" });
    return res.status(200).json({ user: result });
  } catch (err) {
    return res.status(500).json({ message: "Failed to ban user", error: err.message });
  }
});

router.patch("/users/:id/unban", async (req, res) => {
  try {
    const db = getDb(req);
    const result = await db.collection("users").findOneAndUpdate(
      toObjectIdFilter(req.params.id),
      { $set: { isBanned: false, updatedAt: new Date() } },
      { returnDocument: "after", projection: { passwordHash: 0 } }
    );
    if (!result) return res.status(404).json({ message: "User not found" });
    return res.status(200).json({ user: result });
  } catch (err) {
    return res.status(500).json({ message: "Failed to unban user", error: err.message });
  }
});

router.patch("/users/:id/promote-seller", async (req, res) => {
  try {
    const db = getDb(req);
    const result = await db.collection("users").findOneAndUpdate(
      toObjectIdFilter(req.params.id),
      {
        $set: {
          role: "seller",
          sellerStatus: "approved",
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after", projection: { passwordHash: 0 } }
    );
    if (!result) return res.status(404).json({ message: "User not found" });
    return res.status(200).json({ user: result });
  } catch (err) {
    return res.status(500).json({ message: "Failed to promote user", error: err.message });
  }
});

// Sellers management
router.get("/sellers", async (req, res) => {
  try {
    const db = getDb(req);
    const status = String(req.query.status || "all").toLowerCase();
    const filter = {
      role: { $ne: "admin" },
      $or: [
        { role: "seller" },
        { sellerStatus: { $in: ["pending", "approved", "rejected"] } },
      ],
    };
    if (status !== "all") {
      filter.sellerStatus = status;
    }

    const sellers = await db
      .collection("users")
      .find(filter, { projection: { passwordHash: 0 } })
      .sort({ createdAt: -1 })
      .toArray();

    return res.status(200).json({ sellers });
  } catch (err) {
    return res.status(500).json({ message: "Failed to fetch sellers", error: err.message });
  }
});

router.patch("/sellers/:id/approve", async (req, res) => {
  const db = getDb(req);
  const result = await db.collection("users").findOneAndUpdate(
    toObjectIdFilter(req.params.id),
    {
      $set: {
        role: "seller",
        sellerStatus: "approved",
        rejectionReason: "",
        updatedAt: new Date(),
      },
    },
    { returnDocument: "after", projection: { passwordHash: 0 } }
  );
  if (!result) return res.status(404).json({ message: "Seller not found" });

  if (result.email) {
    sendBechedawEmail(
      mailTemplates.sellerDecision({
        userEmail: result.email,
        status: "approved",
      })
    ).catch(() => {});
  }

  return res.status(200).json({ seller: result });
});

router.patch("/sellers/:id/reject", async (req, res) => {
  const db = getDb(req);
  const reason = String(req.body?.rejectionReason || "").trim();
  const result = await db.collection("users").findOneAndUpdate(
    toObjectIdFilter(req.params.id),
    {
      $set: {
        sellerStatus: "rejected",
        rejectionReason: reason,
        updatedAt: new Date(),
      },
    },
    { returnDocument: "after", projection: { passwordHash: 0 } }
  );
  if (!result) return res.status(404).json({ message: "Seller not found" });

  if (result.email) {
    sendBechedawEmail(
      mailTemplates.sellerDecision({
        userEmail: result.email,
        status: "rejected",
        reason,
      })
    ).catch(() => {});
  }

  return res.status(200).json({ seller: result });
});

router.patch("/sellers/:id/suspend", async (req, res) => {
  const db = getDb(req);
  const result = await db.collection("users").findOneAndUpdate(
    toObjectIdFilter(req.params.id),
    { $set: { isBanned: true, updatedAt: new Date() } },
    { returnDocument: "after", projection: { passwordHash: 0 } }
  );
  if (!result) return res.status(404).json({ message: "Seller not found" });
  return res.status(200).json({ seller: result });
});

router.patch("/sellers/:id/unsuspend", async (req, res) => {
  const db = getDb(req);
  const result = await db.collection("users").findOneAndUpdate(
    toObjectIdFilter(req.params.id),
    { $set: { isBanned: false, updatedAt: new Date() } },
    { returnDocument: "after", projection: { passwordHash: 0 } }
  );
  if (!result) return res.status(404).json({ message: "Seller not found" });
  return res.status(200).json({ seller: result });
});

// Categories CRUD + attached listings delete guard
router.post("/categories", async (req, res) => {
  try {
    const db = getDb(req);
    const name = String(req.body?.name || "").trim();
    if (!name) return res.status(400).json({ message: "Category name is required" });

    const doc = {
      name,
      slug: slugifyCategory(name),
      description: String(req.body?.description || "").trim(),
      image: String(req.body?.image || "").trim(),
      isActive: req.body?.isActive !== false,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const result = await db.collection("categories").insertOne(doc);
    return res.status(201).json({ category: { _id: result.insertedId, ...doc } });
  } catch (err) {
    return res.status(500).json({ message: "Failed to create category", error: err.message });
  }
});

router.patch("/categories/:id", async (req, res) => {
  try {
    const db = getDb(req);
    const updates = { updatedAt: new Date() };
    if (req.body?.name !== undefined) {
      updates.name = String(req.body.name).trim();
      updates.slug = slugifyCategory(req.body.name);
    }
    if (req.body?.description !== undefined) updates.description = String(req.body.description).trim();
    if (req.body?.image !== undefined) updates.image = String(req.body.image).trim();
    if (req.body?.isActive !== undefined) updates.isActive = Boolean(req.body.isActive);

    const result = await db
      .collection("categories")
      .findOneAndUpdate(toObjectIdFilter(req.params.id), { $set: updates }, { returnDocument: "after" });
    if (!result) return res.status(404).json({ message: "Category not found" });
    return res.status(200).json({ category: result });
  } catch (err) {
    return res.status(500).json({ message: "Failed to update category", error: err.message });
  }
});

router.delete("/categories/:id", async (req, res) => {
  try {
    const db = getDb(req);
    const category = await db.collection("categories").findOne(toObjectIdFilter(req.params.id));
    if (!category) return res.status(404).json({ message: "Category not found" });

    const attachedCount = await db.collection("listings").countDocuments({
      category: {
        $in: [
          String(category.name || "").toLowerCase(),
          String(category.slug || "").toLowerCase(),
        ],
      },
    });
    if (attachedCount > 0) {
      return res.status(409).json({
        message: `Cannot delete category with ${attachedCount} attached listing(s)`,
      });
    }

    await db.collection("categories").deleteOne(toObjectIdFilter(req.params.id));
    return res.status(200).json({ message: "Category deleted" });
  } catch (err) {
    return res.status(500).json({ message: "Failed to delete category", error: err.message });
  }
});

// Orders & Refunds
router.get("/orders", async (req, res) => {
  try {
    const db = getDb(req);
    const orders = await db.collection("orders").find({}).sort({ createdAt: -1 }).toArray();
    return res.status(200).json({ orders });
  } catch (err) {
    return res.status(500).json({ message: "Failed to fetch orders", error: err.message });
  }
});

router.patch("/orders/:id/refund", async (req, res) => {
  try {
    const db = getDb(req);
    const decision = String(req.body?.decision || "").toLowerCase();
    if (!["approve", "reject"].includes(decision)) {
      return res.status(400).json({ message: "decision must be approve or reject" });
    }

    const filter = toObjectIdFilter(req.params.id);
    const order = await db.collection("orders").findOne(filter);
    if (!order) return res.status(404).json({ message: "Order not found" });

    if (decision === "approve") {
      await db.collection("orders").updateOne(filter, {
        $set: { paymentStatus: "refunded", status: "refunded", updatedAt: new Date() },
      });
      await db.collection("payments").updateMany(
        { orderId: String(order._id) },
        { $set: { status: "refunded", updatedAt: new Date() } }
      );
    } else {
      await db.collection("orders").updateOne(filter, {
        $set: { paymentStatus: "paid", updatedAt: new Date() },
      });
    }

    const updated = await db.collection("orders").findOne(filter);
    return res.status(200).json({ order: updated });
  } catch (err) {
    return res.status(500).json({ message: "Refund update failed", error: err.message });
  }
});

// Reviews moderation
router.get("/reviews", async (req, res) => {
  try {
    const db = getDb(req);
    const reviews = await db.collection("reviews").find({}).sort({ createdAt: -1 }).toArray();
    return res.status(200).json({ reviews });
  } catch (err) {
    return res.status(500).json({ message: "Failed to fetch reviews", error: err.message });
  }
});

router.delete("/reviews/:id", async (req, res) => {
  try {
    const db = getDb(req);
    const del = await db.collection("reviews").deleteOne(toObjectIdFilter(req.params.id));
    if (!del.deletedCount) return res.status(404).json({ message: "Review not found" });
    return res.status(200).json({ message: "Review removed" });
  } catch (err) {
    return res.status(500).json({ message: "Failed to delete review", error: err.message });
  }
});

export default router;