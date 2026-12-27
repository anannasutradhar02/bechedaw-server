import express from "express";
import { verifyBetterAuth } from "../../middleware/verifyBetterAuth.js";

const router = express.Router();

router.post("/chat", verifyBetterAuth, async (req, res) => {
  try {
    const { message } = req.body || {};
    if (!message || !String(message).trim()) {
      return res.status(400).json({ message: "Message is required" });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ message: "GEMINI_API_KEY is not configured" });
    }

    const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";

    const listings = await req.db
      .collection("listings")
      .find({ status: { $in: ["approved", "active"] } })
      .project({ title: 1, price: 1, condition: 1, location: 1, category: 1 })
      .limit(15)
      .toArray();

    const prompt = [
      "You are Bechedaw Assistant for Bechedaw.com (a pre-owned marketplace in Bangladesh).",
      "Recommend ONLY from the provided listings. Never invent prices, items, or availability.",
      `Available listings: ${JSON.stringify(listings)}`,
      `User question: ${message}`,
    ].join("\n");

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
        }),
      }
    );

    const data = await response.json();
    if (!response.ok) {
      return res.status(response.status).json({
        message: data.error?.message || "Gemini request failed",
      });
    }

    const reply =
      data.candidates?.[0]?.content?.parts?.[0]?.text ||
      "Sorry, I could not generate a response.";

    return res.status(200).json({ reply });
  } catch (error) {
    return res.status(500).json({ message: "AI assistant error", error: error.message });
  }
});

export default router;