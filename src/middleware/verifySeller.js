import { ObjectId } from "mongodb";

const getDb = (req) => req.db || req.app?.locals?.db;

function normalizeId(value) {
  if (!value) return "";
  if (typeof value === "object" && value._bsontype === "ObjectId") {
    return value.toString();
  }
  return String(value).trim();
}

export async function verifySeller(req, res, next) {
  try {
    const authUser = req.user;
    if (!authUser) {
      return res.status(401).json({ message: "Authentication required" });
    }

    if (String(authUser.role || "").toLowerCase() === "admin") {
      return next();
    }

    const db = getDb(req);
    const userId = normalizeId(authUser.id || authUser.sub || authUser._id);
    const userEmail = String(authUser.email || "").trim().toLowerCase();

    let dbUser = null;
    if (db) {
      const filters = [];
      if (userId) {
        filters.push({ _id: userId });
        if (ObjectId.isValid(userId)) {
          filters.push({ _id: new ObjectId(userId) });
        }
      }
      if (userEmail) {
        filters.push({ email: userEmail });
      }
      if (filters.length > 0) {
        dbUser = await db.collection("users").findOne({ $or: filters });
      }
    }

    const effectiveUser = dbUser || authUser;

    if (effectiveUser?.isBanned) {
      return res.status(403).json({
        message: "Your account is suspended. Contact support.",
      });
    }

    const role = String(effectiveUser?.role || "").toLowerCase();
    const sellerStatus = String(effectiveUser?.sellerStatus || "").toLowerCase();

    if (role === "admin") {
      req.user = { ...authUser, role: "admin" };
      return next();
    }

    if (role !== "seller") {
      return res.status(403).json({
        message: "Seller access required to perform this action",
      });
    }

    if (sellerStatus === "pending") {
      return res.status(403).json({
        message: "Your seller application is pending admin approval",
        code: "SELLER_PENDING",
      });
    }

    if (sellerStatus === "rejected") {
      return res.status(403).json({
        message: "Your seller application was rejected",
        code: "SELLER_REJECTED",
      });
    }

    if (sellerStatus && sellerStatus !== "approved") {
      return res.status(403).json({
        message: "Approved seller status is required",
      });
    }

    req.user = {
      ...authUser,
      role: "seller",
      sellerStatus: sellerStatus || "approved",
    };

    return next();
  } catch (err) {
    return res.status(500).json({
      message: "Failed to verify seller authorization",
      error: err.message,
    });
  }
}