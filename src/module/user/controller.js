import crypto from "crypto";
import { ObjectId } from "mongodb";
import {
  getAllUsers,
  getUserByEmail,
  getUserById,
  updateUserRole,
  upsertUser,
} from "./model.js";

const AUTH_COOKIE_NAME = "bechedaw_token";
const AUTH_COOKIE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const PASSWORD_POLICY_REGEX = /^(?=.*[a-z])(?=.*[A-Z]).{6,}$/;

function isProductionCookieEnv() {
  return (
    process.env.NODE_ENV === "production" ||
    process.env.COOKIE_SAME_SITE === "none"
  );
}

function getCookieOptions(maxAge = AUTH_COOKIE_MAX_AGE) {
  const isProd = isProductionCookieEnv();
  return {
    httpOnly: true,
    sameSite: isProd ? "none" : "lax",
    secure: isProd,
    maxAge,
    path: "/",
  };
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derivedKey = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derivedKey}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(":")) return false;
  const [salt, originalHex] = storedHash.split(":");
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  const originalBuf = Buffer.from(originalHex, "hex");
  if (derivedBuf.length !== originalBuf.length) return false;
  return crypto.timingSafeEqual(derivedBuf, originalBuf);
}

function createSessionToken(user) {
  const secret =
    process.env.AUTH_SECRET ||
    process.env.BETTER_AUTH_SECRET ||
    "bechedaw-dev-secret";
  const payload = Buffer.from(
    JSON.stringify({
      sub: String(user._id),
      email: user.email,
      role: user.role || "user",
      exp: Date.now() + AUTH_COOKIE_MAX_AGE,
    })
  ).toString("base64url");
  const signature = crypto
    .createHmac("sha256", secret)
    .update(payload)
    .digest("base64url");
  return `${payload}.${signature}`;
}

function setAuthCookie(res, token) {
  res.cookie(AUTH_COOKIE_NAME, token, getCookieOptions(AUTH_COOKIE_MAX_AGE));
}

export async function handleRegisterUser(req, res) {
  try {
    const db = req.app?.locals?.db || req.db;
    if (!db) {
      return res
        .status(503)
        .json({ message: "Database connection unavailable." });
    }

    const { name, email, password, image, role, sellerStatus, shopName, phone } =
      req.body || {};
    const normalizedEmail = String(email || "")
      .trim()
      .toLowerCase();

    if (!String(name || "").trim() || !normalizedEmail || !password) {
      return res
        .status(400)
        .json({ message: "Name, email, and password are required." });
    }

    if (!PASSWORD_POLICY_REGEX.test(String(password))) {
      return res.status(400).json({
        message:
          "Password must be at least 6 characters and include both uppercase and lowercase letters.",
      });
    }

    const usersCollection = db.collection("users");
    const existingUser = await usersCollection.findOne({
      email: normalizedEmail,
    });
    if (existingUser) {
      return res
        .status(409)
        .json({ message: "An account with this email already exists." });
    }

    const normalizedRole = role === "seller" ? "seller" : "user";
    const normalizedSellerStatus =
      normalizedRole === "seller"
        ? sellerStatus === "approved"
          ? "approved"
          : "pending"
        : "none";

    const now = new Date();
    const newUser = {
      name: String(name).trim(),
      email: normalizedEmail,
      passwordHash: hashPassword(password),
      image: image ? String(image).trim() : "",
      role: normalizedRole,
      sellerStatus: normalizedSellerStatus,
      shopName: normalizedRole === "seller" ? String(shopName || "").trim() : "",
      phone: normalizedRole === "seller" ? String(phone || "").trim() : "",
      isBanned: false,
      createdAt: now,
      updatedAt: now,
    };

    const result = await usersCollection.insertOne(newUser);
    const createdUser = {
      _id: result.insertedId,
      name: newUser.name,
      email: newUser.email,
      image: newUser.image,
      role: newUser.role,
      sellerStatus: newUser.sellerStatus,
      shopName: newUser.shopName,
      phone: newUser.phone,
    };

    if (normalizedRole === "seller" && normalizedSellerStatus === "pending") {
      await db.collection("sellerApplications").insertOne({
        userId: result.insertedId,
        userEmail: newUser.email,
        userName: newUser.name,
        businessName: newUser.shopName || `${newUser.name}'s Store`,
        phone: newUser.phone,
        description: "Submitted during seller registration.",
        documentUrl: "",
        status: "pending",
        rejectionReason: "",
        createdAt: now,
        updatedAt: now,
      });
    }

    const token = createSessionToken(createdUser);
    setAuthCookie(res, token);

    return res.status(201).json({
      message: "Account created successfully.",
      token,
      user: createdUser,
    });
  } catch (error) {
    return res.status(500).json({
      message:
        error instanceof Error ? error.message : "Failed to register user.",
    });
  }
}

export async function handleLoginUser(req, res) {
  try {
    const db = req.app?.locals?.db || req.db;
    if (!db) {
      return res
        .status(503)
        .json({ message: "Database connection unavailable." });
    }

    const { email, password } = req.body || {};
    const normalizedEmail = String(email || "")
      .trim()
      .toLowerCase();

    if (!normalizedEmail || !password) {
      return res
        .status(400)
        .json({ message: "Email and password are required." });
    }

    const user = await db.collection("users").findOne({ email: normalizedEmail });
    if (!user || !verifyPassword(password, user.passwordHash)) {
      return res.status(401).json({ message: "Invalid email or password." });
    }

    if (user.isBanned) {
      return res
        .status(403)
        .json({ message: "Your account has been suspended." });
    }

    const safeUser = {
      _id: user._id,
      name: user.name,
      email: user.email,
      image: user.image || "",
      role: user.role || "user",
      sellerStatus: user.sellerStatus || "none",
    };

    const token = createSessionToken(safeUser);
    setAuthCookie(res, token);

    return res.status(200).json({
      message: "Signed in successfully.",
      token,
      user: safeUser,
    });
  } catch (error) {
    return res.status(500).json({
      message: error instanceof Error ? error.message : "Failed to sign in.",
    });
  }
}

export async function handleSyncUser(req, res) {
  try {
    const email = req.user?.email || req.body?.email;
    if (!email) {
      return res.status(400).json({ message: "Email is required" });
    }

    const user = await upsertUser(req.db, {
      email,
      name: req.user?.name || req.body?.name || "",
      image: req.user?.picture || req.body?.image || "",
    });

    res.status(200).json({ message: "User synced", user });
  } catch (error) {
    res
      .status(500)
      .json({ message: "Failed to sync user", error: error.message });
  }
}

export async function handleGetMe(req, res) {
  try {
    const email = req.user?.email;
    if (!email) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const user = await getUserByEmail(req.db, email);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    res.status(200).json({ user });
  } catch (error) {
    res
      .status(500)
      .json({ message: "Failed to fetch profile", error: error.message });
  }
}

export async function handleUpdateMe(req, res) {
  try {
    const email = req.user?.email;
    if (!email) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const db = req.app?.locals?.db || req.db;
    if (!db) {
      return res
        .status(503)
        .json({ message: "Database connection unavailable." });
    }

    const {
      name,
      image,
      phone,
      address,
      businessName,
      shopName,
      businessDescription,
    } = req.body || {};

    const updateFields = { updatedAt: new Date() };
    if (name !== undefined) updateFields.name = String(name).trim();
    if (image !== undefined) updateFields.image = String(image).trim();
    if (phone !== undefined) updateFields.phone = String(phone).trim();
    if (address !== undefined) updateFields.address = String(address).trim();
    if (businessName !== undefined || shopName !== undefined) {
      updateFields.shopName = String(businessName ?? shopName).trim();
    }
    if (businessDescription !== undefined) {
      updateFields.businessDescription = String(businessDescription).trim();
    }

    const user = await db.collection("users").findOneAndUpdate(
      { email: String(email).toLowerCase().trim() },
      { $set: updateFields },
      { returnDocument: "after" }
    );

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    return res.status(200).json({ message: "Profile updated", user });
  } catch (error) {
    return res.status(500).json({
      message: "Failed to update profile",
      error: error.message,
    });
  }
}

export async function handleRequestSeller(req, res) {
  try {
    const email = req.user?.email;
    if (!email) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const db = req.app?.locals?.db || req.db;
    const {
      businessName,
      shopName,
      businessDescription,
      description,
      address,
      nidOrTradeId,
      documentUrl,
      nidUrl,
      phone,
    } = req.body || {};

    const resolvedBusinessName = String(businessName || shopName || "").trim();
    const resolvedDescription = String(
      businessDescription || description || ""
    ).trim();
    const resolvedAddress = String(address || "").trim();
    const resolvedDoc = String(
      documentUrl || nidUrl || nidOrTradeId || ""
    ).trim();

    const now = new Date();
    const result = await db.collection("users").findOneAndUpdate(
      { email: String(email).toLowerCase().trim() },
      {
        $set: {
          sellerStatus: "pending",
          rejectionReason: "",
          ...(resolvedBusinessName ? { shopName: resolvedBusinessName } : {}),
          ...(resolvedDescription
            ? { businessDescription: resolvedDescription }
            : {}),
          ...(resolvedAddress ? { address: resolvedAddress } : {}),
          ...(phone ? { phone: String(phone).trim() } : {}),
          updatedAt: now,
        },
      },
      { returnDocument: "after" }
    );

    if (!result) {
      return res.status(404).json({ message: "User not found" });
    }

    await db.collection("sellerApplications").updateOne(
      { userId: result._id },
      {
        $set: {
          userId: result._id,
          userEmail: result.email,
          userName: result.name || "",
          businessName: resolvedBusinessName || result.shopName || "",
          description: resolvedDescription,
          address: resolvedAddress || result.address || "",
          documentUrl: resolvedDoc,
          phone: String(phone || result.phone || "").trim(),
          status: "pending",
          rejectionReason: "",
          updatedAt: now,
        },
        $setOnInsert: { createdAt: now },
      },
      { upsert: true }
    );

    res
      .status(200)
      .json({ message: "Seller request submitted", user: result });
  } catch (error) {
    res.status(500).json({
      message: "Failed to request seller status",
      error: error.message,
    });
  }
}

export async function handleGetAllUsers(req, res) {
  try {
    const users = await getAllUsers(req.db);
    res.status(200).json({ users });
  } catch (error) {
    res
      .status(500)
      .json({ message: "Failed to fetch users", error: error.message });
  }
}

export async function handleGetUserById(req, res) {
  try {
    const user = await getUserById(req.db, req.params.id);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    res.status(200).json({ user });
  } catch (error) {
    res
      .status(500)
      .json({ message: "Failed to fetch user", error: error.message });
  }
}

export async function handleUpdateUserRole(req, res) {
  try {
    const { role } = req.body;
    const allowedRoles = ["user", "buyer", "seller", "admin"];
    if (!allowedRoles.includes(role)) {
      return res.status(400).json({ message: "Invalid role" });
    }

    const normalizedRole = role === "buyer" ? "user" : role;
    const user = await updateUserRole(req.db, req.params.id, normalizedRole);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    if (normalizedRole === "seller") {
      const query = ObjectId.isValid(req.params.id)
        ? { _id: new ObjectId(req.params.id) }
        : { _id: req.params.id };
      await req.db.collection("users").updateOne(query, {
        $set: { sellerStatus: "approved", updatedAt: new Date() },
      });
    }

    res.status(200).json({ message: "Role updated", user });
  } catch (error) {
    res
      .status(500)
      .json({ message: "Failed to update role", error: error.message });
  }
}

export async function handleUpdateSellerStatus(req, res) {
  try {
    const { sellerStatus, rejectionReason = "" } = req.body || {};
    const allowed = ["none", "pending", "approved", "rejected"];
    if (!allowed.includes(sellerStatus)) {
      return res.status(400).json({ message: "Invalid sellerStatus" });
    }

    const db = req.app?.locals?.db || req.db;
    const query = ObjectId.isValid(req.params.id)
      ? { _id: new ObjectId(req.params.id) }
      : { _id: req.params.id };

    const existing = await db.collection("users").findOne(query);
    if (!existing) {
      return res.status(404).json({ message: "User not found" });
    }

    const now = new Date();
    const update = {
      sellerStatus,
      updatedAt: now,
    };

    if (sellerStatus === "approved") {
      update.role = "seller";
      update.rejectionReason = "";
    } else if (sellerStatus === "rejected") {
      if (existing.role !== "admin") {
        update.role = "user";
      }
      update.rejectionReason = String(rejectionReason || "").trim();
    }

    const user = await db
      .collection("users")
      .findOneAndUpdate(query, { $set: update }, { returnDocument: "after" });

    await db.collection("sellerApplications").updateOne(
      { userId: existing._id },
      {
        $set: {
          status: sellerStatus,
          rejectionReason:
            sellerStatus === "rejected"
              ? String(rejectionReason || "").trim()
              : "",
          reviewedAt: now,
          updatedAt: now,
        },
      }
    );

    res.status(200).json({ message: "Seller status updated", user });
  } catch (error) {
    res.status(500).json({
      message: "Failed to update seller status",
      error: error.message,
    });
  }
}

export async function handleUpdateBanStatus(req, res) {
  try {
    const { isBanned } = req.body;
    const query = ObjectId.isValid(req.params.id)
      ? { _id: new ObjectId(req.params.id) }
      : { _id: req.params.id };

    const user = await req.db.collection("users").findOneAndUpdate(
      query,
      { $set: { isBanned: Boolean(isBanned), updatedAt: new Date() } },
      { returnDocument: "after" }
    );

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    res.status(200).json({ message: "Ban status updated", user });
  } catch (error) {
    res
      .status(500)
      .json({ message: "Failed to update ban status", error: error.message });
  }
}