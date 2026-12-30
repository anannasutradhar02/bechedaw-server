import { Router } from "express";
import { ObjectId } from "mongodb";
import { verifyBetterAuth } from "../../middleware/verifyBetterAuth.js";

const router = Router();

const getUserKey = (req) =>
  req.user?.email ? String(req.user.email).trim().toLowerCase() : null;

router.get("/", verifyBetterAuth, async (req, res) => {
  try {
    const db = req.app.locals.db || req.db;
    const userKey = getUserKey(req);
    if (!userKey) return res.status(401).json({ message: "Unauthorized" });

    const items = await db
      .collection("wishlists")
      .find({ userEmail: userKey })
      .sort({ createdAt: -1 })
      .toArray();

    const listingIds = items
      .map((i) => i.listingId)
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id));

    const listings = listingIds.length
      ? await db
          .collection("listings")
          .find({ _id: { $in: listingIds } })
          .toArray()
      : [];

    res.status(200).json({ wishlist: items, listings });
  } catch (err) {
    res.status(500).json({ message: "Failed to load wishlist" });
  }
});

router.post("/toggle", verifyBetterAuth, async (req, res) => {
  try {
    const db = req.app.locals.db || req.db;
    const userKey = getUserKey(req);
    const listingId = String(req.body?.listingId || "").trim();

    if (!userKey) return res.status(401).json({ message: "Unauthorized" });
    if (!ObjectId.isValid(listingId)) {
      return res.status(400).json({ message: "Invalid listingId" });
    }

    const col = db.collection("wishlists");
    const existing = await col.findOne({ userEmail: userKey, listingId });

    if (existing) {
      await col.deleteOne({ _id: existing._id });
      return res.status(200).json({ wishlisted: false, listingId });
    }

    await col.insertOne({
      userEmail: userKey,
      listingId,
      createdAt: new Date(),
    });
    return res.status(201).json({ wishlisted: true, listingId });
  } catch (err) {
    res.status(500).json({ message: "Failed to toggle wishlist" });
  }
});

export default router;