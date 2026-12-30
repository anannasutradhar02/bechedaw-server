import express from "express";
import { verifyBetterAuth } from "../../middleware/verifyBetterAuth.js";

const router = express.Router();

const getDbInstance = (req) => req.db || req.app?.locals?.db;

router.post("/chat", verifyBetterAuth, async (req, res) => {
  try {
    const db = getDbInstance(req);
    if (!db) {
      return res.status(500).json({ message: "Database connection unavailable" });
    }

    const rawMessage = req.body?.message;
    const message = typeof rawMessage === "string" ? rawMessage.trim() : "";
    if (!message) {
      return res.status(400).json({ message: "Message is required" });
    }
    if (message.length > 1000) {
      return res.status(400).json({ message: "Message is too long (max 1000 characters)" });
    }

    const apiKey = (process.env.GEMINI_API_KEY || "").trim();
    if (!apiKey) {
      return res.status(500).json({ message: "GEMINI_API_KEY is not configured" });
    }

    const model = (process.env.GEMINI_MODEL || "gemini-2.5-flash").trim();

    const listings = await db
      .collection("listings")
      .find({ status: { $in: ["approved", "active"] } })
      .project({ title: 1, price: 1, condition: 1, location: 1, category: 1 })
      .limit(15)
      .toArray();

    const prompt = [
      "You are Bechedaw Assistant for Bechedaw.com (a pre-owned marketplace in Bangladesh).",
      "Recommend ONLY from the provided listings. Never invent prices, items, or availability.",
      "If no listing matches, say so clearly and ask a brief clarifying question.",
      `Available listings: ${JSON.stringify(listings)}`,
      `User question: ${message}`,
    ].join("\n");

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 20000);

    let response;
    try {
      response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
          }),
        }
      );
    } finally {
      clearTimeout(timeoutId);
    }

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return res.status(response.status).json({
        message: data.error?.message || "Gemini request failed",
      });
    }

    const parts = data.candidates?.[0]?.content?.parts || [];
    const reply =
      parts
        .map((p) => p?.text || "")
        .join("")
        .trim() || "Sorry, I could not generate a response.";

    return res.status(200).json({ reply });
  } catch (error) {
    const isAbort = error?.name === "AbortError";
    return res.status(isAbort ? 504 : 500).json({
      message: isAbort ? "AI assistant timed out" : "AI assistant error",
      error: error?.message || "Unknown error",
    });
  }
});

export default router;