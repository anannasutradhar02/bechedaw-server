import { connectDB } from "../config/db.js";

export async function databaseMiddleware(req, res, next) {
  try {
    const db = await connectDB();
    req.db = db;
    req.app.locals.db = db;
    next();
  } catch (error) {
    console.error("MongoDB connection error:", error);
    res.status(503).json({
      message: "Database connection unavailable.",
    });
  }
}