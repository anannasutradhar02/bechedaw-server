import { Router } from "express";
import { verifyBetterAuth } from "../../middleware/verifyBetterAuth.js";
import {
  handleCreateReview,
  handleGetMyReviews,
  handleGetPublicReviews,
  handleGetReviewByOrder,
  handleGetSellerReviews,
} from "./controller.js";

const router = Router();

router.get("/", handleGetPublicReviews);
router.get("/me", verifyBetterAuth, handleGetMyReviews);
router.get("/mine", verifyBetterAuth, handleGetMyReviews);
router.get("/seller", verifyBetterAuth, handleGetSellerReviews);
router.get("/order/:orderId", verifyBetterAuth, handleGetReviewByOrder);
router.post("/", verifyBetterAuth, handleCreateReview);

export default router;