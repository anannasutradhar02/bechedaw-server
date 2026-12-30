import { ObjectId } from "mongodb";

export async function findReviewByOrderId(db, orderId) {
  return db.collection("reviews").findOne({ orderId: String(orderId) });
}

export async function createReviewDoc(db, payload) {
  const result = await db.collection("reviews").insertOne(payload);
  return { _id: result.insertedId, ...payload };
}

export async function getReviewsByBuyer(db, buyerId, buyerEmail) {
  const conditions = [];
  if (buyerId) conditions.push({ buyerId: String(buyerId) });
  if (buyerEmail) conditions.push({ buyerEmail: String(buyerEmail).toLowerCase() });
  if (conditions.length === 0) return [];

  return db
    .collection("reviews")
    .find({ $or: conditions })
    .sort({ createdAt: -1 })
    .toArray();
}

export async function getReviewsBySeller(db, sellerId, sellerEmail) {
  const conditions = [];
  if (sellerId) {
    conditions.push({ sellerId: String(sellerId) });
    if (ObjectId.isValid(String(sellerId))) {
      conditions.push({ sellerId: new ObjectId(String(sellerId)) });
    }
  }
  if (sellerEmail) {
    conditions.push({ sellerEmail: String(sellerEmail).toLowerCase() });
  }
  if (conditions.length === 0) return [];

  return db
    .collection("reviews")
    .find({ $or: conditions })
    .sort({ createdAt: -1 })
    .toArray();
}

export async function getFeaturedOrAllReviews(db, limit = 12) {
  return db
    .collection("reviews")
    .find({})
    .sort({ createdAt: -1 })
    .limit(limit)
    .toArray();
}

export async function getReviewById(db, id) {
  if (!ObjectId.isValid(id)) return null;
  return db.collection("reviews").findOne({ _id: new ObjectId(id) });
}