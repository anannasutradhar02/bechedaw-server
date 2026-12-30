import express from "express";
import { ObjectId } from "mongodb";
import Stripe from "stripe";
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

let stripeClient = null;
const getStripe = () => {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  if (!stripeClient) stripeClient = new Stripe(key);
  return stripeClient;
};

const getDb = (req) => req.app.locals.db || req.db;

function buildIdQuery(id) {
  const str = String(id || "").trim();
  return ObjectId.isValid(str) ? { _id: new ObjectId(str) } : { _id: str };
}

router.post("/", verifyBetterAuth, handleCreateOrder);
router.get("/me", verifyBetterAuth, handleGetMyOrders);
router.get("/my", verifyBetterAuth, handleGetMyOrders);
router.get("/mine", verifyBetterAuth, handleGetMyOrders);
router.get("/my-orders", verifyBetterAuth, handleGetMyOrders);
router.get("/seller-orders", verifyBetterAuth, verifySeller, handleGetSellerOrders);
router.get("/all", verifyBetterAuth, verifyAdmin, handleGetAllOrders);
router.get("/:id", verifyBetterAuth, handleGetOrderById);
router.patch("/:id/cancel", verifyBetterAuth, handleCancelOrder);
router.patch("/:id/deliver", verifyBetterAuth, handleDeliverOrder);
router.patch("/:id/status", verifyBetterAuth, handleUpdateOrderStatus);

// Mark confirmed order as shipped (seller / admin)
router.patch("/:id/ship", verifyBetterAuth, async (req, res) => {
  try {
    const db = getDb(req);
    if (!db) return res.status(503).json({ message: "Database unavailable" });

    const { id } = req.params;
    if (!ObjectId.isValid(id)) return res.status(400).json({ message: "Invalid order ID" });

    const order = await db.collection("orders").findOne({ _id: new ObjectId(id) });
    if (!order) return res.status(404).json({ message: "Order not found" });

    const role = String(req.user?.role || "").toLowerCase();
    const userId = String(req.user?.id || req.user?._id || "");
    const isAdmin = role === "admin";
    const isSeller = String(order.sellerId || "") === userId;
    if (!isAdmin && !isSeller) return res.status(403).json({ message: "Forbidden" });

    const currentStatus = String(order.status || "pending").toLowerCase();
    if (currentStatus !== "confirmed") {
      return res.status(409).json({
        message: `Cannot ship order from ${currentStatus}; must be confirmed first`,
      });
    }

    const now = new Date();
    const updated = await db.collection("orders").findOneAndUpdate(
      { _id: order._id },
      {
        $set: { status: "shipped", shippedAt: now, updatedAt: now },
        $push: {
          statusHistory: { status: "shipped", changedBy: userId, role, at: now },
        },
      },
      { returnDocument: "after" }
    );

    return res.status(200).json({ order: updated?.value ?? updated });
  } catch (err) {
    return res.status(500).json({ message: "Failed to mark order as shipped", error: err.message });
  }
});

// Refund order + Stripe refund + restore listing availability
router.post("/:id/refund", verifyBetterAuth, async (req, res) => {
  try {
    const db = getDb(req);
    if (!db) return res.status(503).json({ message: "Database unavailable" });

    const { id } = req.params;
    if (!ObjectId.isValid(id)) return res.status(400).json({ message: "Invalid order ID" });

    const order = await db.collection("orders").findOne({ _id: new ObjectId(id) });
    if (!order) return res.status(404).json({ message: "Order not found" });

    const role = String(req.user?.role || "").toLowerCase();
    const userId = String(req.user?.id || req.user?._id || "");
    const isAdmin = role === "admin";
    const isSeller = String(order.sellerId || "") === userId;
    const isBuyer = String(order.buyerId || "") === userId;
    if (!isAdmin && !isSeller && !isBuyer) {
      return res.status(403).json({ message: "Forbidden" });
    }

    if (order.status === "refunded" || order.paymentStatus === "refunded") {
      return res.status(409).json({ message: "Order is already refunded" });
    }

    const reason = String(req.body?.reason || "Order refunded").trim();
    let stripeRefund = null;

    if (order.paymentStatus === "paid") {
      const stripe = getStripe();
      const paymentIntentId =
        order.paymentIntentId ||
        (String(order.transactionId || "").startsWith("pi_")
          ? String(order.transactionId)
          : null);
      const chargeId = String(order.transactionId || "").startsWith("ch_")
        ? String(order.transactionId)
        : null;

      if (stripe && (paymentIntentId || chargeId)) {
        stripeRefund = await stripe.refunds.create({
          ...(paymentIntentId ? { payment_intent: paymentIntentId } : { charge: chargeId }),
          reason: "requested_by_customer",
          metadata: { orderId: String(order._id), refundedBy: userId },
        });
      }
    }

    const now = new Date();
    await db.collection("orders").updateOne(
      { _id: order._id },
      {
        $set: {
          status: "refunded",
          paymentStatus: order.paymentStatus === "paid" ? "refunded" : order.paymentStatus,
          refundId: stripeRefund?.id || `manual_${Date.now()}`,
          refundReason: reason,
          refundedAt: now,
          updatedAt: now,
        },
        $push: {
          statusHistory: {
            status: "refunded",
            reason,
            refundId: stripeRefund?.id || null,
            changedBy: userId,
            role,
            at: now,
          },
        },
      }
    );

    await db.collection("payments").updateMany(
      { orderId: String(order._id) },
      {
        $set: {
          status: "refunded",
          refundId: stripeRefund?.id || null,
          refundReason: reason,
          refundedAt: now,
        },
      }
    );

    if (order.listingId) {
      await db.collection("listings").updateOne(buildIdQuery(order.listingId), {
        $set: {
          status: "active",
          isSold: false,
          buyerId: null,
          buyerEmail: null,
          updatedAt: now,
        },
      });
    }

    const updatedOrder = await db.collection("orders").findOne({ _id: order._id });
    return res.status(200).json({
      message: "Refund processed successfully",
      refund: stripeRefund,
      order: updatedOrder,
    });
  } catch (err) {
    return res.status(500).json({ message: "Refund failed", error: err.message });
  }
});

export default router;