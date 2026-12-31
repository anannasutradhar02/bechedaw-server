import crypto from "crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";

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

function getJwtSecrets() {
  const candidates = [
    process.env.JWT_SECRET,
    process.env.AUTH_SECRET,
    process.env.BETTER_AUTH_SECRET,
    "bechedaw-dev-secret",
  ].filter(Boolean);
  return [...new Set(candidates)];
}

function verifyCustomToken(token) {
  if (!token || !token.includes(".")) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [payloadB64, signatureB64] = parts;
  if (!payloadB64 || !signatureB64) return null;

  const secret =
    process.env.AUTH_SECRET ||
    process.env.BETTER_AUTH_SECRET ||
    "bechedaw-dev-secret";

  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(payloadB64)
    .digest("base64url");

  const sigBuf = Buffer.from(signatureB64);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  if (!payload?.exp || Date.now() > Number(payload.exp)) {
    return null;
  }

  return payload;
}

function verifyStandardJwt(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, signatureB64] = parts;
  if (!headerB64 || !payloadB64 || !signatureB64) return null;

  const data = `${headerB64}.${payloadB64}`;
  const sigBuf = Buffer.from(signatureB64, "base64url");

  const isValidSig = getJwtSecrets().some((secret) => {
    const expectedSig = crypto
      .createHmac("sha256", secret)
      .update(data)
      .digest();
    return (
      expectedSig.length === sigBuf.length &&
      crypto.timingSafeEqual(expectedSig, sigBuf)
    );
  });

  if (!isValidSig) return null;

  try {
    const header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8"));
    if (header?.alg && String(header.alg).toUpperCase() !== "HS256") {
      return null;
    }

    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    if (payload?.exp !== undefined) {
      const expNum = Number(payload.exp);
      const nowSec = Math.floor(Date.now() / 1000);
      const expMs = expNum > 1e12 ? expNum : expNum * 1000;
      if (Number.isNaN(expNum) || Date.now() >= expMs || nowSec >= expMs / 1000) {
        return null;
      }
    }

    return payload;
  } catch {
    return null;
  }
}

export async function verifyBetterAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || "";
    const bearerToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const cookies = parseCookies(req.headers.cookie || "");
    const token = bearerToken || cookies[AUTH_COOKIE_NAME] || "";

    if (!token) {
      return res.status(401).json({ error: "Missing Bearer token" });
    }

    let payload = verifyStandardJwt(token) || verifyCustomToken(token);

    if (!payload) {
      const JWKS = createRemoteJWKSet(new URL(`${AUTH_BASE_URL}/api/auth/jwks`));
      const verified = await jwtVerify(token, JWKS, {
        issuer: AUTH_BASE_URL,
        audience: AUTH_BASE_URL,
      });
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
      id: userId,
      sub: userId,
      email: payload.email,
      name,
      role,
      sellerStatus,
      isBanned,
    };
    req.auth = { ...(req.auth || {}), userId };

    return next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired token" });
  }
}