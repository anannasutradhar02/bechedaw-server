import { ObjectId } from "mongodb";
import { getDB } from "../../config/db.js";

const COLLECTION_NAME = "listings";

export function getListingsCollection() {
  return getDB().collection(COLLECTION_NAME);
}

export async function findAllListings(filter = {}) {
  return getListingsCollection()
    .find(filter)
    .sort({ createdAt: -1 })
    .toArray();
}

export async function findListingById(id) {
  if (!ObjectId.isValid(id)) return null;
  return getListingsCollection().findOne({ _id: new ObjectId(id) });
}

export async function createListing(data) {
  const doc = {
    ...data,
    status: data.status || "pending",
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const result = await getListingsCollection().insertOne(doc);
  return { _id: result.insertedId, ...doc };
}

export async function updateListingById(id, data) {
  if (!ObjectId.isValid(id)) return null;

  const updateDoc = {
    $set: {
      ...data,
      updatedAt: new Date(),
    },
  };

  const result = await getListingsCollection().findOneAndUpdate(
    { _id: new ObjectId(id) },
    updateDoc,
    { returnDocument: "after" }
  );

  return result;
}

export async function deleteListingById(id) {
  if (!ObjectId.isValid(id)) return null;

  return getListingsCollection().findOneAndDelete({
    _id: new ObjectId(id),
  });
}