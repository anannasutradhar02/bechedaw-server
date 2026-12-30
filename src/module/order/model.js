import { ObjectId } from "mongodb";

const COLLECTION_NAME = "orders";

function buildIdMatch(value) {
  if (!value) return null;
  const raw =
    typeof value === "object" && value._bsontype === "ObjectId"
      ? value.toString()
      : String(value).trim();
  if (!raw) return null;

  if (ObjectId.isValid(raw)) {
    return { $in: [raw, new ObjectId(raw)] };
  }
  return raw;
}

export async function createOrder(db, orderData) {
  const result = await db.collection(COLLECTION_NAME).insertOne({
    ...orderData,
    status: orderData.status || "pending",
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return result;
}

export async function getOrdersByBuyer(db, buyerId, buyerEmail = "") {
  const conditions = [];
  const match = buildIdMatch(buyerId);
  if (match) conditions.push({ buyerId: match });

  const normalizedEmail = String(buyerEmail || "").trim().toLowerCase();
  if (normalizedEmail) {
    conditions.push({ buyerEmail: normalizedEmail });
  }

  if (conditions.length === 0) return [];

  return db
    .collection(COLLECTION_NAME)
    .find({ $or: conditions })
    .sort({ createdAt: -1 })
    .toArray();
}

export async function getOrdersBySeller(db, sellerId, sellerEmail = "") {
  const conditions = [];
  const match = buildIdMatch(sellerId);
  if (match) conditions.push({ sellerId: match });

  const normalizedEmail = String(sellerEmail || "").trim().toLowerCase();
  if (normalizedEmail) {
    conditions.push({ sellerEmail: normalizedEmail });
  }

  if (conditions.length === 0) return [];

  return db
    .collection(COLLECTION_NAME)
    .find({ $or: conditions })
    .sort({ createdAt: -1 })
    .toArray();
}

export async function getAllOrders(db) {
  return db.collection(COLLECTION_NAME).find({}).sort({ createdAt: -1 }).toArray();
}

export async function getOrderById(db, id) {
  if (!ObjectId.isValid(id)) return null;
  return db.collection(COLLECTION_NAME).findOne({ _id: new ObjectId(id) });
}

export async function updateOrderStatus(db, id, status) {
  if (!ObjectId.isValid(id)) return null;
  const result = await db.collection(COLLECTION_NAME).findOneAndUpdate(
    { _id: new ObjectId(id) },
    { $set: { status, updatedAt: new Date() } },
    { returnDocument: "after" }
  );
  return result;
}