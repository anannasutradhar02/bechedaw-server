

import { Router } from "express";
import { verifySeller } from "../../middleware/verifySeller.js";
import { verifyToken } from "../../middleware/verifyToken.js";
import {
  createNewListing,
  getListingById,
  getListings,
  removeListing,
  updateListing,
} from "./controller.js";

const router = Router();

router.get("/", getListings);
router.get("/:id", getListingById);

router.post("/", verifyToken, verifySeller, createNewListing);
router.patch("/:id", verifyToken, verifySeller, updateListing);
router.delete("/:id", verifyToken, verifySeller, removeListing);

export default router;