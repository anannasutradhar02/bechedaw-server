import { ObjectId } from "mongodb";

const COLLECTION_NAME = "users";

export async function upsertUser(db, userData) {
  const normalizedEmail = String(userData.email || "").trim().toLowerCase();
  const filter = { email: normalizedEmail };
  const update = {
    $set: {
      name: userData.name || "",
      image: userData.image || "",
      updatedAt: new Date(),
    },
    $setOnInsert: {
      email: normalizedEmail,
      role: userData.role || "buyer",
      sellerStatus: userData.sellerStatus || "none",
      isBanned: false,
      createdAt: new Date(),
    },
  };
  return db.collection(COLLECTION_NAME).findOneAndUpdate(filter, update, {
    upsert: true,
    returnDocument: "after",
  });
}

export async function getUserByEmail(db, email) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  return db.collection(COLLECTION_NAME).findOne({ email: normalizedEmail });
}

export async function getUserById(db, id) {
  if (!ObjectId.isValid(id)) return null;
  return db.collection(COLLECTION_NAME).findOne({ _id: new ObjectId(id) });
}

export async function getAllUsers(db) {
  return db.collection(COLLECTION_NAME).find({}).sort({ createdAt: -1 }).toArray();
}

export async function updateUserRole(db, id, role) {
  if (!ObjectId.isValid(id)) return null;
  return db.collection(COLLECTION_NAME).findOneAndUpdate(
    { _id: new ObjectId(id) },
    { $set: { role, updatedAt: new Date() } },
    { returnDocument: "after" }
  );
}