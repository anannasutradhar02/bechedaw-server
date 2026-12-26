import { ObjectId } from "mongodb";

const COLLECTION_NAME = "payments";

export async function createPayment(db, paymentData) {
  const result = await db.collection(COLLECTION_NAME).insertOne({
    ...paymentData,
    status: paymentData.status || "pending",
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return result;
}

export async function getPaymentsByUser(db, userId) {
  return db
    .collection(COLLECTION_NAME)
    .find({ userId })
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

export async function updatePaymentStatus(db, id, status, transactionId = null) {
  if (!ObjectId.isValid(id)) return null;
  const updateFields = { status, updatedAt: new Date() };
  if (transactionId) {
    updateFields.transactionId = transactionId;
  }

  return db.collection(COLLECTION_NAME).findOneAndUpdate(
    { _id: new ObjectId(id) },
    { $set: updateFields },
    { returnDocument: "after" }
  );
}