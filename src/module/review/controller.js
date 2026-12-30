import { ObjectId } from "mongodb";
import {
  createReviewDoc,
  findReviewByOrderId,
  getFeaturedOrAllReviews,
  getReviewsByBuyer,
  getReviewsBySeller,
} from "./model.js";

const getDbInstance = (req) => req.db || req.app?.locals?.db;

export async function handleCreateReview(req, res) {
  try {
    const db = getDbInstance(req);
    if (!db) {
      return res.status(500).json({ message: "Database connection unavailable" });
    }

    const { orderId, rating, comment } = req.body || {};
    if (!orderId || !ObjectId.isValid(String(orderId))) {
      return res.status(400).json({ message: "Valid orderId is required" });
    }

    const numericRating = Number(rating);
    if (!Number.isFinite(numericRating) || numericRating < 1 || numericRating > 5) {
      return res.status(400).json({ message: "Rating must be between 1 and 5" });
    }

    const trimmedComment = String(comment || "").trim();
    if (!trimmedComment) {
      return res.status(400).json({ message: "Review comment is required" });
    }

    const order = await db
      .collection("orders")
      .findOne({ _id: new ObjectId(String(orderId)) });
    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }

    const userId = String(req.user?.id || req.user?.sub || "");
    const userEmail = String(req.user?.email || "").trim().toLowerCase();
    const isBuyer =
      (userId && String(order.buyerId || "") === userId) ||
      (userEmail && String(order.buyerEmail || "").toLowerCase() === userEmail);

    if (!isBuyer && req.user?.role !== "admin") {
      return res.status(403).json({ message: "Only the buyer can review this order" });
    }

    const orderStatus = String(order.status || "").toLowerCase();
    if (orderStatus !== "delivered" && orderStatus !== "completed") {
      return res.status(400).json({
        message: "Reviews are only allowed after the order is delivered",
      });
    }

    const duplicate = await findReviewByOrderId(db, order._id);
    if (duplicate) {
      return res
        .status(409)
        .json({ message: "You have already submitted a review for this order" });
    }

    const reviewDoc = {
      orderId: String(order._id),
      listingId: order.listingId ? String(order.listingId) : null,
      listingTitle: order.listingTitle || "Marketplace Item",
      sellerId: order.sellerId ? String(order.sellerId) : null,
      sellerEmail: order.sellerEmail ? String(order.sellerEmail).toLowerCase() : null,
      buyerId: userId || String(order.buyerId || ""),
      buyerEmail: userEmail || String(order.buyerEmail || "").toLowerCase(),
      userName: req.user?.name || "Verified Buyer",
      rating: numericRating,
      comment: trimmedComment,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const review = await createReviewDoc(db, reviewDoc);

    await db
      .collection("orders")
      .updateOne(
        { _id: order._id },
        { $set: { hasReview: true, reviewId: String(review._id), updatedAt: new Date() } }
      );

    return res.status(201).json({
      message: "Review submitted successfully",
      review,
    });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to submit review", error: error.message });
  }
}

export async function handleGetMyReviews(req, res) {
  try {
    const db = getDbInstance(req);
    if (!db) {
      return res.status(500).json({ message: "Database connection unavailable" });
    }

    const userId = String(req.user?.id || req.user?.sub || "");
    const userEmail = String(req.user?.email || "").trim().toLowerCase();
    const reviews = await getReviewsByBuyer(db, userId, userEmail);
    return res.status(200).json({ reviews });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to load reviews", error: error.message });
  }
}

export async function handleGetSellerReviews(req, res) {
  try {
    const db = getDbInstance(req);
    if (!db) {
      return res.status(500).json({ message: "Database connection unavailable" });
    }

    const sellerId = String(req.user?.id || req.user?.sub || req.user?._id || "");
    const sellerEmail = String(req.user?.email || "").trim().toLowerCase();
    const reviews = await getReviewsBySeller(db, sellerId, sellerEmail);

    const totalReviews = reviews.length;
    const averageRating =
      totalReviews > 0
        ? Number(
            (
              reviews.reduce((sum, r) => sum + Number(r.rating || 0), 0) /
              totalReviews
            ).toFixed(1)
          )
        : 0;

    return res.status(200).json({
      reviews,
      stats: { totalReviews, averageRating },
    });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to load seller reviews", error: error.message });
  }
}

export async function handleGetReviewByOrder(req, res) {
  try {
    const db = getDbInstance(req);
    if (!db) {
      return res.status(500).json({ message: "Database connection unavailable" });
    }

    const review = await findReviewByOrderId(db, req.params.orderId);
    return res.status(200).json({ review: review || null });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to check order review", error: error.message });
  }
}

export async function handleGetPublicReviews(req, res) {
  try {
    const db = getDbInstance(req);
    if (!db) {
      return res.status(500).json({ message: "Database connection unavailable" });
    }

    const limit = Math.min(24, Math.max(1, Number(req.query.limit) || 6));
    const reviews = await getFeaturedOrAllReviews(db, limit);
    return res.status(200).json({ reviews });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to load reviews", error: error.message });
  }
}