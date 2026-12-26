import express from "express";
import { verifyAdmin } from "../../middleware/verifyAdmin.js";
import { verifyToken } from "../../middleware/verifyToken.js";
import {
  handleGetAllUsers,
  handleGetMe,
  handleGetUserById,
  handleSyncUser,
  handleUpdateUserRole,
} from "./controller.js";

const router = express.Router();

router.post("/sync", verifyToken, handleSyncUser);
router.get("/me", verifyToken, handleGetMe);
router.get("/", verifyToken, verifyAdmin, handleGetAllUsers);
router.get("/:id", verifyToken, verifyAdmin, handleGetUserById);
router.patch("/:id/role", verifyToken, verifyAdmin, handleUpdateUserRole);

export default router;