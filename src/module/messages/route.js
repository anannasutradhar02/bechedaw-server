import express from "express";
import { ObjectId } from "mongodb";
import { verifyBetterAuth } from "../../middleware/verifyBetterAuth.js";

const router = express.Router();
const getDb = (req) => req.db || req.app?.locals?.db;

function getUserKey(user) {
  return String(user?.id || user?.sub || user?._id || user?.email || "").trim();
}

router.get("/threads", verifyBetterAuth, async (req, res) => {
  try {
    const db = getDb(req);
    if (!db) return res.status(503).json({ message: "Database connection unavailable" });

    const me = getUserKey(req.user);
    const threads = await db
      .collection("message_threads")
      .find({ participants: me })
      .sort({ updatedAt: -1 })
      .toArray();

    return res.status(200).json({ threads });
  } catch (err) {
    return res.status(500).json({ message: "Failed to load threads", error: err.message });
  }
});

router.get("/:listingId", verifyBetterAuth, async (req, res) => {
  try {
    const db = getDb(req);
    if (!db) return res.status(503).json({ message: "Database connection unavailable" });

    const me = getUserKey(req.user);
    const listingId = String(req.params.listingId);
    const messages = await db
      .collection("messages")
      .find({ listingId, participants: me })
      .sort({ createdAt: 1 })
      .limit(200)
      .toArray();

    return res.status(200).json({ messages });
  } catch (err) {
    return res.status(500).json({ message: "Failed to load messages", error: err.message });
  }
});

router.post("/:listingId", verifyBetterAuth, async (req, res) => {
  try {
    const db = getDb(req);
    if (!db) return res.status(503).json({ message: "Database connection unavailable" });

    const text = String(req.body?.text || "").trim();
    if (!text) {
      return res.status(400).json({ message: "Message text is required" });
    }

    const listingId = String(req.params.listingId);
    const filter = ObjectId.isValid(listingId)
      ? { _id: new ObjectId(listingId) }
      : { _id: listingId };
    const listing = await db.collection("listings").findOne(filter);
    if (!listing) {
      return res.status(404).json({ message: "Listing not found" });
    }

    const senderId = getUserKey(req.user);
    const sellerId = String(listing.sellerId || listing.userId || listing.sellerEmail || "");
    const recipientId = String(req.body?.recipientId || sellerId || "").trim();
    const participants = Array.from(new Set([senderId, recipientId].filter(Boolean)));
    const now = new Date();

    const doc = {
      listingId,
      listingTitle: listing.title || "Listing",
      senderId,
      senderName: req.user?.name || req.user?.email || "User",
      recipientId,
      participants,
      text,
      createdAt: now,
    };

    const inserted = await db.collection("messages").insertOne(doc);

    await db.collection("message_threads").updateOne(
      { listingId, participants: { $all: participants } },
      {
        $set: {
          listingId,
          listingTitle: listing.title || "Listing",
          participants,
          lastMessage: text,
          updatedAt: now,
        },
        $setOnInsert: { createdAt: now },
      },
      { upsert: true }
    );

    return res.status(201).json({
      message: { _id: inserted.insertedId, ...doc },
    });
  } catch (err) {
    return res.status(500).json({ message: "Failed to send message", error: err.message });
  }
});

export default router;