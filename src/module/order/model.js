import { ObjectId } from "mongodb";

const COLLECTION_NAME = "orders";

export async function createOrder(db, orderData) {
  const result = await db.collection(COLLECTION_NAME).insertOne({
    ...orderData,
    status: orderData.status || "pending",
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return result;
}

export async function getOrdersByBuyer(db, buyerId) {
  return db
    .collection(COLLECTION_NAME)
    .find({ buyerId })
    .sort({ createdAt: -1 })
    .toArray();
}

export async function getOrdersBySeller(db, sellerId) {
  return db
    .collection(COLLECTION_NAME)
    .find({ sellerId })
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