import { ObjectId } from "mongodb";
import crypto from "crypto";

const COLLECTION_NAME = "payments";

export function generateTransactionId(prefix = "TXN") {
  const rand = crypto.randomBytes(4).toString("hex").toUpperCase();
  return `${prefix}_${Date.now()}_${rand}`;
}

export async function ensurePaymentIndexes(db) {
  await db
    .collection(COLLECTION_NAME)
    .createIndex({ transactionId: 1 }, { unique: true, sparse: true });
}

export async function createPayment(db, paymentData) {
  const doc = {
    ...paymentData,
    transactionId: paymentData.transactionId || generateTransactionId("PAY"),
    status: paymentData.status || "pending",
    createdAt: paymentData.createdAt || new Date(),
    updatedAt: new Date(),
  };
  const result = await db.collection(COLLECTION_NAME).insertOne(doc);
  return { ...result, payment: { _id: result.insertedId, ...doc } };
}

export async function getPaymentsByUser(db, userId) {
  return db
    .collection(COLLECTION_NAME)
    .find({ userId: String(userId) })
    .sort({ createdAt: -1 })
    .toArray();
}

export async function getAllPayments(db) {
  return db.collection(COLLECTION_NAME).find({}).sort({ createdAt: -1 }).toArray();
}

export async function getPaymentById(db, id) {
  if (!ObjectId.isValid(id)) return null;
  return db.collection(COLLECTION_NAME).findOne({ _id: new ObjectId(id) });
}

export async function getPaymentByTransactionId(db, transactionId) {
  if (!transactionId) return null;
  return db.collection(COLLECTION_NAME).findOne({ transactionId: String(transactionId) });
}

export async function updatePaymentStatus(db, id, status, transactionId = null) {
  if (!ObjectId.isValid(id)) return null;
  const updateFields = { status, updatedAt: new Date() };
  if (transactionId) {
    updateFields.transactionId = String(transactionId);
  }

  return db.collection(COLLECTION_NAME).findOneAndUpdate(
    { _id: new ObjectId(id) },
    { $set: updateFields },
    { returnDocument: "after" }
  );
}