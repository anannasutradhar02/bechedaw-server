import express from "express";
import { verifyAdmin } from "../../middleware/verifyAdmin.js";
import { verifySeller } from "../../middleware/verifySeller.js";
import { verifyToken } from "../../middleware/verifyToken.js";
import {
  handleCreateOrder,
  handleGetAllOrders,
  handleGetMyOrders,
  handleGetOrderById,
  handleGetSellerOrders,
  handleUpdateOrderStatus,
} from "./controller.js";

const router = express.Router();

router.post("/", verifyToken, handleCreateOrder);
router.get("/my-orders", verifyToken, handleGetMyOrders);
router.get("/seller-orders", verifyToken, verifySeller, handleGetSellerOrders);
router.get("/all", verifyToken, verifyAdmin, handleGetAllOrders);
router.get("/:id", verifyToken, handleGetOrderById);
router.patch("/:id/status", verifyToken, verifySeller, handleUpdateOrderStatus);

export default router;