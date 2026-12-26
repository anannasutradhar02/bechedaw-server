import express from "express";
import { verifyAdmin } from "../../middleware/verifyAdmin.js";
import { verifyToken } from "../../middleware/verifyToken.js";
import {
  handleCreatePayment,
  handleGetAllPayments,
  handleGetMyPayments,
  handleGetPaymentById,
  handleUpdatePaymentStatus,
} from "./controller.js";

const router = express.Router();

router.post("/", verifyToken, handleCreatePayment);
router.get("/my-payments", verifyToken, handleGetMyPayments);
router.get("/all", verifyToken, verifyAdmin, handleGetAllPayments);
router.get("/:id", verifyToken, handleGetPaymentById);
router.patch("/:id/status", verifyToken, verifyAdmin, handleUpdatePaymentStatus);

export default router;