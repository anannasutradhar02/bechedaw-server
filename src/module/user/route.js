import crypto from "crypto";
import express from "express";
import { verifyAdmin } from "../../middleware/verifyAdmin.js";
import { verifyBetterAuth } from "../../middleware/verifyBetterAuth.js";
import {
  handleGetAllUsers,
  handleGetMe,
  handleGetUserById,
  handleLoginUser,
  handleRegisterUser,
  handleRequestSeller,
  handleSyncUser,
  handleUpdateBanStatus,
  handleUpdateMe,
  handleUpdateSellerStatus,
  handleUpdateUserRole,
} from "./controller.js";

const router = express.Router();

const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const isProductionCookieEnv = () =>
  process.env.NODE_ENV === "production" ||
  process.env.COOKIE_SAME_SITE === "none";

const getCookieOptions = (maxAge) => {
  const isProd = isProductionCookieEnv();
  return {
    httpOnly: true,
    sameSite: isProd ? "none" : "lax",
    secure: isProd,
    maxAge,
    path: "/",
  };
};

const getClearCookieOptions = () => {
  const isProd = isProductionCookieEnv();
  return {
    httpOnly: true,
    sameSite: isProd ? "none" : "lax",
    secure: isProd,
    path: "/",
  };
};

const getClientUrl = () => {
  const raw = (process.env.CLIENT_URL || "http://localhost:3000")
    .split(",")[0]
    .trim();
  return raw.replace(/\/+$/, "");
};

const getGoogleClientId = () =>
  process.env.GOOGLE_CLIENT_ID ||
  process.env.AUTH_GOOGLE_ID ||
  process.env.GOOGLE_OAUTH_CLIENT_ID ||
  process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ||
  "";

const getGoogleClientSecret = () =>
  process.env.GOOGLE_CLIENT_SECRET ||
  process.env.AUTH_GOOGLE_SECRET ||
  process.env.GOOGLE_OAUTH_CLIENT_SECRET ||
  "";

const getGoogleCallbackUrl = (req) => {
  if (process.env.GOOGLE_CALLBACK_URL) {
    return process.env.GOOGLE_CALLBACK_URL;
  }
  const proto = req.headers["x-forwarded-proto"] || req.protocol || "http";
  const host = req.headers["x-forwarded-host"] || req.get("host");
  return `${proto}://${host}/api/auth/google/callback`;
};

function signCustomToken(user) {
  const secret =
    process.env.AUTH_SECRET ||
    process.env.BETTER_AUTH_SECRET ||
    "bechedaw-dev-secret";

  const payload = {
    sub: String(user._id),
    email: String(user.email || "").trim().toLowerCase(),
    name: user.name || "",
    role: user.role || "user",
    exp: Date.now() + TOKEN_TTL_MS,
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url"
  );
  const signatureB64 = crypto
    .createHmac("sha256", secret)
    .update(payloadB64)
    .digest("base64url");

  return `${payloadB64}.${signatureB64}`;
}

function readCookies(req) {
  const header = req.headers?.cookie || "";
  return header.split(";").reduce((acc, part) => {
    const idx = part.indexOf("=");
    if (idx === -1) return acc;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    acc[key] = decodeURIComponent(val);
    return acc;
  }, {});
}

router.post("/register", handleRegisterUser);
router.post("/login", handleLoginUser);
router.post("/logout", (req, res) => {
  const clearOpts = getClearCookieOptions();
  res.clearCookie("bechedaw_token", clearOpts);
  res.clearCookie("bechedaw_session", clearOpts);
  res.clearCookie("bechedaw_oauth_state", clearOpts);
  res.clearCookie("bechedaw_oauth_intent", clearOpts);
  return res.status(200).json({ message: "Logged out successfully." });
});

router.post("/sync", verifyBetterAuth, handleSyncUser);
router.get("/me", verifyBetterAuth, handleGetMe);
router.patch("/me", verifyBetterAuth, handleUpdateMe);
router.patch("/request-seller", verifyBetterAuth, handleRequestSeller);

// Google OAuth routes MUST stay BEFORE "/:id"
router.get("/google/status", (req, res) => {
  return res.json({
    hasClientId: Boolean(getGoogleClientId()),
    hasClientSecret: Boolean(getGoogleClientSecret()),
    callbackUrl: getGoogleCallbackUrl(req),
    clientUrl: getClientUrl(),
    cwd: process.cwd(),
  });
});

router.get("/google", (req, res) => {
  const clientId = getGoogleClientId();
  if (!clientId) {
    const clientUrl = getClientUrl();
    return res.redirect(
      `${clientUrl}/login?error=${encodeURIComponent("Google OAuth is not configured on the server.")}`
    );
  }

  const intent =
    String(req.query?.intent || "").toLowerCase() === "seller"
      ? "seller"
      : "buyer";

  const state = crypto.randomBytes(16).toString("hex");
  const cookieOpts = getCookieOptions(10 * 60 * 1000);
  res.cookie("bechedaw_oauth_state", state, cookieOpts);
  res.cookie("bechedaw_oauth_intent", intent, cookieOpts);

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getGoogleCallbackUrl(req),
    response_type: "code",
    scope: "openid email profile",
    state,
    prompt: "select_account",
  });

  return res.redirect(
    `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`
  );
});

router.get("/google/callback", async (req, res) => {
  const clientUrl = getClientUrl();
  const { code, error, state } = req.query;
  const cookies = readCookies(req);
  const clearOpts = getClearCookieOptions();

  if (error || !code) {
    res.clearCookie("bechedaw_oauth_state", clearOpts);
    res.clearCookie("bechedaw_oauth_intent", clearOpts);
    return res.redirect(
      `${clientUrl}/login?error=${encodeURIComponent(String(error || "Google sign-in cancelled"))}`
    );
  }

  const expectedState = cookies.bechedaw_oauth_state;
  if (!expectedState || String(state || "") !== expectedState) {
    res.clearCookie("bechedaw_oauth_state", clearOpts);
    res.clearCookie("bechedaw_oauth_intent", clearOpts);
    return res.redirect(
      `${clientUrl}/login?error=${encodeURIComponent("Invalid OAuth state. Please try signing in again.")}`
    );
  }

  const clientId = getGoogleClientId();
  const clientSecret = getGoogleClientSecret();
  if (!clientId || !clientSecret) {
    return res.redirect(
      `${clientUrl}/login?error=${encodeURIComponent("Google OAuth credentials are missing.")}`
    );
  }

  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: String(code),
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: getGoogleCallbackUrl(req),
        grant_type: "authorization_code",
      }),
    });

    const tokenData = await tokenRes.json();
    if (!tokenRes.ok || !tokenData.access_token) {
      return res.redirect(
        `${clientUrl}/login?error=${encodeURIComponent("Failed to exchange Google token.")}`
      );
    }

    const profileRes = await fetch(
      "https://www.googleapis.com/oauth2/v3/userinfo",
      {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      }
    );
    const profile = await profileRes.json();
    if (!profileRes.ok || !profile?.email) {
      return res.redirect(
        `${clientUrl}/login?error=${encodeURIComponent("Could not read Google account email.")}`
      );
    }

    const db = req.app.locals.db || req.db;
    const usersCol = db.collection("users");
    const normalizedEmail = String(profile.email).toLowerCase().trim();
    const wantsSeller = cookies.bechedaw_oauth_intent === "seller";

    let user = await usersCol.findOne({ email: normalizedEmail });
    if (user?.isBanned) {
      return res.redirect(
        `${clientUrl}/login?error=${encodeURIComponent("Your account is suspended.")}`
      );
    }

    const now = new Date();
    if (!user) {
      const newUser = {
        name: profile.name || normalizedEmail.split("@")[0],
        email: normalizedEmail,
        image: profile.picture || "",
        provider: "google",
        googleSub: profile.sub,
        role: wantsSeller ? "seller" : "user",
        sellerStatus: wantsSeller ? "pending" : "none",
        isBanned: false,
        createdAt: now,
        updatedAt: now,
      };
      const insertResult = await usersCol.insertOne(newUser);
      user = { ...newUser, _id: insertResult.insertedId };
    } else {
      const updateFields = {
        name: user.name || profile.name || normalizedEmail.split("@")[0],
        image: profile.picture || user.image || "",
        googleSub: profile.sub,
        updatedAt: now,
      };
      if (
        wantsSeller &&
        user.role !== "admin" &&
        user.sellerStatus !== "approved"
      ) {
        updateFields.role = "seller";
        updateFields.sellerStatus = "pending";
      }
      await usersCol.updateOne({ _id: user._id }, { $set: updateFields });
      user = { ...user, ...updateFields };
    }

    res.clearCookie("bechedaw_oauth_intent", clearOpts);
    res.clearCookie("bechedaw_oauth_state", clearOpts);

    const authToken = signCustomToken(user);
    const cookieOpts = getCookieOptions(TOKEN_TTL_MS);
    res.cookie("bechedaw_token", authToken, cookieOpts);
    res.cookie("bechedaw_session", authToken, cookieOpts);

    const safeUser = {
      _id: String(user._id),
      id: String(user._id),
      name: user.name,
      email: user.email,
      image: user.image || "",
      role: user.role || "user",
      sellerStatus: user.sellerStatus || "none",
    };

    const payload = Buffer.from(
      JSON.stringify({ token: authToken, user: safeUser })
    ).toString("base64url");

    return res.redirect(
      `${clientUrl}/login?oauth=${encodeURIComponent(payload)}`
    );
  } catch (err) {
    return res.redirect(
      `${clientUrl}/login?error=${encodeURIComponent(err.message || "Google OAuth failed")}`
    );
  }
});

router.get("/", verifyBetterAuth, verifyAdmin, handleGetAllUsers);
router.get("/:id", verifyBetterAuth, verifyAdmin, handleGetUserById);
router.patch("/:id/role", verifyBetterAuth, verifyAdmin, handleUpdateUserRole);
router.patch(
  "/:id/seller-status",
  verifyBetterAuth,
  verifyAdmin,
  handleUpdateSellerStatus
);
router.patch("/:id/ban", verifyBetterAuth, verifyAdmin, handleUpdateBanStatus);

export default router;