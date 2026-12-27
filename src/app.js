import cors from "cors";
import express from "express";
import { databaseMiddleware } from "./middleware/databaseMiddleware.js";
import aiRoutes from "./module/ai/route.js";
import analyticsRoutes from "./module/analytics/route.js";
import listingRoutes from "./module/listing/route.js";
import orderRoutes from "./module/order/route.js";
import paymentRoutes from "./module/payment/route.js";
import userRoutes from "./module/user/route.js";

const app = express();

const allowedOrigins = (
  process.env.CLIENT_URL || "http://localhost:3000"
)
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error("Not allowed by CORS"));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);
app.use(express.json());

app.use(databaseMiddleware);

app.get("/", (req, res) => {
  res.status(200).json({ message: "Bechedaw server is running" });
});

app.use("/api/listings", listingRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/users", userRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/ai", aiRoutes);
app.use("/api/analytics", analyticsRoutes);

export default app;