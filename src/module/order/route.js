import express from "express";
import { verifyAdmin } from "../../middleware/verifyAdmin.js";
import { verifyBetterAuth } from "../../middleware/verifyBetterAuth.js";
import { verifySeller } from "../../middleware/verifySeller.js";
import {
  handleCancelOrder,
  handleCreateOrder,
  handleDeliverOrder,
  handleGetAllOrders,
  handleGetMyOrders,
  handleGetOrderById,
  handleGetSellerOrders,
  handleUpdateOrderStatus,
} from "./controller.js";

const router = express.Router();

router.post("/", verifyBetterAuth, handleCreateOrder);
router.get("/me", verifyBetterAuth, handleGetMyOrders);
router.get("/mine", verifyBetterAuth, handleGetMyOrders);
router.get("/my-orders", verifyBetterAuth, handleGetMyOrders);
router.get("/seller-orders", verifyBetterAuth, verifySeller, handleGetSellerOrders);
router.get("/all", verifyBetterAuth, verifyAdmin, handleGetAllOrders);
router.get("/:id", verifyBetterAuth, handleGetOrderById);
router.patch("/:id/cancel", verifyBetterAuth, handleCancelOrder);
router.patch("/:id/deliver", verifyBetterAuth, handleDeliverOrder);
router.patch("/:id/status", verifyBetterAuth, handleUpdateOrderStatus);

export default router;