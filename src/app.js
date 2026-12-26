import cors from "cors";
import express from "express";
import { databaseMiddleware } from "./middleware/databaseMiddleware.js";
import listingRoutes from "./module/listing/route.js";
import orderRoutes from "./module/order/route.js";
import paymentRoutes from "./module/payment/route.js";
import userRoutes from "./module/user/route.js";

const app = express();

app.use(
  cors({
    origin: process.env.CLIENT_URL || "http://localhost:3000",
    credentials: true,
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

export default app;