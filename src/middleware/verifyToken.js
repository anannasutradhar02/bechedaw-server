import crypto from "crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { verifyJwt } from "../utils/jwt.js";

const AUTH_BASE_URL = process.env.BETTER_AUTH_URL || "http://localhost:3000";
const AUTH_COOKIE_NAME = "bechedaw_token";

function parseCookies(cookieHeader = "") {
  return cookieHeader
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .reduce((acc, part) => {
      const idx = part.indexOf("=");
      if (idx > -1) {
        acc[part.slice(0, idx).trim()] = decodeURIComponent(
          part.slice(idx + 1).trim()
        );
      }
      return acc;
    }, {});
}

function getSecrets() {
  const candidates = [
    process.env.JWT_SECRET,
    process.env.AUTH_SECRET,
    process.env.BETTER_AUTH_SECRET,
    "bechedaw-dev-secret",
  ].filter(Boolean);
  return [...new Set(candidates)];
}

function verifyCustomTwoPartToken(token) {
  if (!token || !token.includes(".")) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [payloadB64, signatureB64] = parts;
  if (!payloadB64 || !signatureB64) return null;

  const isValid = getSecrets().some((secret) => {
    const expectedSig = crypto
      .createHmac("sha256", secret)
      .update(payloadB64)
      .digest("base64url");
    const sigBuf = Buffer.from(signatureB64);
    const expBuf = Buffer.from(expectedSig);
    return (
      sigBuf.length === expBuf.length &&
      crypto.timingSafeEqual(sigBuf, expBuf)
    );
  });

  if (!isValid) return null;

  try {
    const payload = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8")
    );
    if (!payload?.exp) return null;
    const expNum = Number(payload.exp);
    const expMs = expNum > 1e12 ? expNum : expNum * 1000;
    if (Number.isNaN(expNum) || Date.now() >= expMs) return null;
    return payload;
  } catch {
    return null;
  }
}

let JWKS;
function getJWKS() {
  if (JWKS) return JWKS;
  const baseUrl = (process.env.CLIENT_URL || AUTH_BASE_URL)
    .split(",")[0]
    .trim()
    .replace(/\/+$/, "");
  JWKS = createRemoteJWKSet(new URL(`${baseUrl}/api/auth/jwks`));
  return JWKS;
}

export async function verifyToken(req, res, next) {
  try {
    const authHeader = req.headers.authorization || "";
    const bearerToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const cookies = parseCookies(req.headers.cookie || "");
    const token = bearerToken || cookies[AUTH_COOKIE_NAME] || "";

    if (!token) {
      return res.status(401).json({ message: "Authorization token is required" });
    }

    let payload =
      verifyJwt(token) || verifyCustomTwoPartToken(token) || null;

    if (!payload) {
      const verified = await jwtVerify(token, getJWKS());
      payload = verified.payload;
    }

    const db = req.db || req.app?.locals?.db;
    let role = payload.role || "user";
    let sellerStatus = "none";
    let isBanned = false;
    let name = payload.name || "";
    let userId = payload.sub || payload.id || "";

    if (db && payload.email) {
      const dbUser = await db
        .collection("users")
        .findOne({ email: String(payload.email).toLowerCase() });

      if (dbUser) {
        userId = String(dbUser._id || userId);
        name = dbUser.name || name;
        role = dbUser.role || role;
        sellerStatus = dbUser.sellerStatus || "none";
        isBanned = Boolean(dbUser.isBanned);
      }
    }

    if (isBanned) {
      return res.status(403).json({ message: "Your account has been banned" });
    }

    req.user = {
      ...payload,
      id: userId,
      _id: userId,
      sub: userId,
      email: payload.email,
      name,
      role,
      sellerStatus,
      isBanned,
    };
    req.auth = { ...(req.auth || {}), userId };

    return next();
  } catch (error) {
    console.error("JWT verification failed:", error.message);
    return res.status(401).json({ message: "Invalid or expired token" });
  }
}