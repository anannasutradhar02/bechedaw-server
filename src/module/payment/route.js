import express from "express";
import Stripe from "stripe";
import { ObjectId } from "mongodb";
import { mailTemplates, sendBechedawEmail } from "../../config/emailService.js";
import { verifyAdmin } from "../../middleware/verifyAdmin.js";
import { verifyBetterAuth } from "../../middleware/verifyBetterAuth.js";
import {
  handleCreatePayment,
  handleGetAllPayments,
  handleGetMyPayments,
  handleGetPaymentById,
  handleUpdatePaymentStatus,
} from "./controller.js";
import { createPayment, generateTransactionId } from "./model.js";

const router = express.Router();
let stripeClient = null;

const getStripe = () => {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  if (!stripeClient) stripeClient = new Stripe(key);
  return stripeClient;
};

const getDb = (req) => req.app.locals.db || req.db;
const BLOCKED_STATUSES = ["cancelled", "canceled", "invalid", "refunded"];

function buildIdQuery(id) {
  const str = String(id || "").trim();
  return ObjectId.isValid(str) ? { _id: new ObjectId(str) } : { _id: str };
}

async function markListingAsSold(db, listingId, buyerMeta = {}) {
  if (!db || !listingId) return { ok: false, reason: "missing_params" };
  const query = buildIdQuery(listingId);

  const result = await db.collection("listings").findOneAndUpdate(
    {
      ...query,
      status: { $nin: ["sold"] },
      isSold: { $ne: true },
    },
    {
      $set: {
        status: "sold",
        isSold: true,
        soldAt: new Date(),
        buyerId: buyerMeta.buyerId || null,
        buyerEmail: buyerMeta.buyerEmail || null,
        updatedAt: new Date(),
      },
    },
    { returnDocument: "after" }
  );

  const doc = result?.value ?? result;
  if (!doc) {
    const existing = await db.collection("listings").findOne(query);
    if (!existing) return { ok: false, reason: "not_found" };
    return { ok: false, reason: "already_sold", listing: existing };
  }
  return { ok: true, listing: doc };
}

async function createStripeCheckoutSession(req, res) {
  try {
    const stripe = getStripe();
    if (!stripe) return res.status(500).json({ message: "STRIPE_SECRET_KEY is not configured" });

    const userId = String(req.user?._id || req.user?.id || req.auth?.userId || "");
    if (!userId) return res.status(401).json({ message: "Unauthorized" });

    const db = getDb(req);
    if (!db) return res.status(500).json({ message: "Database unavailable" });

    const { orderId: inputOrderId, listingId: inputListingId, shippingDetails } = req.body || {};
    let order = null;
    let listing = null;

    if (inputOrderId) {
      if (!ObjectId.isValid(String(inputOrderId))) {
        return res.status(400).json({ message: "Invalid orderId" });
      }
      order = await db.collection("orders").findOne({ _id: new ObjectId(String(inputOrderId)) });
      if (!order) return res.status(404).json({ message: "Order not found" });
      if (String(order.buyerId) !== userId && req.user?.role !== "admin") {
        return res.status(403).json({ message: "Not authorized to pay for this order" });
      }
      if (BLOCKED_STATUSES.includes(String(order.status || "").toLowerCase())) {
        return res.status(400).json({ message: "Cannot pay for a cancelled or invalid order" });
      }
      if (order.paymentStatus === "paid") {
        return res.status(409).json({ message: "Order is already paid" });
      }
      if (order.listingId && ObjectId.isValid(String(order.listingId))) {
        listing = await db.collection("listings").findOne({ _id: new ObjectId(String(order.listingId)) });
      }
      if (
        listing &&
        (listing.status === "sold" || listing.isSold === true) &&
        String(listing.buyerId || "") !== userId
      ) {
        return res.status(409).json({ message: "Listing already sold" });
      }
    } else {
      if (!inputListingId || !ObjectId.isValid(String(inputListingId))) {
        return res.status(400).json({ message: "Invalid listingId" });
      }
      listing = await db.collection("listings").findOne({ _id: new ObjectId(String(inputListingId)) });
      if (!listing) return res.status(404).json({ message: "Listing not found" });
      if (listing.status === "sold" || listing.isSold === true) {
        return res.status(409).json({ message: "Listing already sold" });
      }

      const amountBdt = Number(listing.price || 0);
      const buyerObjectId = ObjectId.isValid(userId) ? new ObjectId(userId) : userId;
      const sellerRaw = listing.sellerId || listing.userId || null;
      const sellerValue =
        sellerRaw && ObjectId.isValid(String(sellerRaw)) ? new ObjectId(String(sellerRaw)) : sellerRaw;

      const orderDoc = {
        listingId: listing._id,
        listingTitle: listing.title,
        buyerId: buyerObjectId,
        buyerName: req.user?.name || null,
        buyerEmail: req.user?.email || null,
        sellerId: sellerValue,
        sellerEmail: listing.sellerEmail || null,
        amount: amountBdt,
        totalPrice: amountBdt,
        shippingDetails: shippingDetails || {},
        paymentMethod: "stripe",
        paymentStatus: "unpaid",
        status: "pending",
        createdAt: new Date(),
      };
      const orderResult = await db.collection("orders").insertOne(orderDoc);
      order = { _id: orderResult.insertedId, ...orderDoc };
    }

    const orderId = order._id.toString();
    const listingTitle = listing?.title || order.listingTitle || "Bechedaw Item";
    const amountBdt = Number(order.totalPrice ?? order.amount ?? listing?.price ?? 0);
    if (amountBdt <= 0) return res.status(400).json({ message: "Invalid order amount for Stripe checkout" });

    const currency = String(process.env.STRIPE_CURRENCY || "bdt").toLowerCase();
    const unitAmount =
      currency === "usd"
        ? Math.max(50, Math.round((amountBdt / 120) * 100))
        : Math.max(100, Math.round(amountBdt * 100));

    const clientUrl = (process.env.CLIENT_URL || "http://localhost:3000").split(",")[0].trim();

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      payment_method_types: ["card"],
      line_items: [
        {
          price_data: { currency, product_data: { name: listingTitle }, unit_amount: unitAmount },
          quantity: 1,
        },
      ],
      metadata: {
        orderId,
        listingId: listing?._id?.toString() || String(order.listingId || ""),
        buyerId: userId,
      },
      success_url: `${clientUrl}/checkout/status?status=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${clientUrl}/checkout/status?status=cancel`,
    });

    await db.collection("orders").updateOne(
      { _id: order._id },
      { $set: { stripeSessionId: session.id, amount: amountBdt, totalPrice: amountBdt } }
    );

    return res.status(200).json({ url: session.url, orderId });
  } catch (err) {
    console.error("Stripe checkout error:", err);
    return res
      .status(500)
      .json({ message: err?.raw?.message || err?.message || "Could not start Stripe checkout" });
  }
}

router.post("/stripe/checkout", verifyBetterAuth, createStripeCheckoutSession);
router.post("/init", verifyBetterAuth, createStripeCheckoutSession);

router.get("/stripe/verify", verifyBetterAuth, async (req, res) => {
  try {
    const stripe = getStripe();
    if (!stripe) return res.status(500).json({ paid: false, message: "Stripe is not configured" });

    const sessionId = req.query?.session_id;
    if (!sessionId) return res.status(400).json({ paid: false, message: "Missing session_id" });

    const session = await stripe.checkout.sessions.retrieve(String(sessionId));
    const db = getDb(req);
    const order = db ? await db.collection("orders").findOne({ stripeSessionId: session.id }) : null;
    const paid = session.payment_status === "paid" || order?.paymentStatus === "paid";

    if (db && order && session.payment_status === "paid") {
      const paymentIntentId =
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : session.payment_intent?.id || null;
      const txnId = String(paymentIntentId || session.id || generateTransactionId("STR"));

      const existingPayment = await db.collection("payments").findOne({
        $or: [{ orderId: String(order._id) }, { transactionId: txnId }],
        status: "paid",
      });

      if (!existingPayment) {
        await createPayment(db, {
          orderId: String(order._id),
          userId: String(order.buyerId || session.metadata?.buyerId || ""),
          sellerId: order.sellerId ? String(order.sellerId) : null,
          buyerName: order.buyerName || null,
          buyerEmail: order.buyerEmail || null,
          sellerName: order.sellerName || null,
          listingTitle: order.listingTitle || null,
          amount: Number(order.totalPrice ?? order.amount ?? 0),
          method: "stripe",
          transactionId: txnId,
          status: "paid",
        });
      }

      if (order.paymentStatus !== "paid") {
        await db.collection("orders").updateOne(
          { _id: order._id },
          {
            $set: {
              paymentStatus: "paid",
              status: "confirmed",
              transactionId: txnId,
              paymentIntentId,
              paidAt: new Date(),
              updatedAt: new Date(),
            },
          }
        );
      }

      const listingId = order.listingId || session.metadata?.listingId;
      if (listingId) {
        await markListingAsSold(db, listingId, {
          buyerId: order.buyerId || session.metadata?.buyerId || null,
          buyerEmail: order.buyerEmail || null,
        });
      }

      if (order.buyerEmail && !order.paymentEmailSent) {
        await db.collection("orders").updateOne(
          { _id: order._id },
          { $set: { paymentEmailSent: true } }
        );
        sendBechedawEmail(
          mailTemplates.paymentSuccess({
            buyerEmail: order.buyerEmail,
            orderId: String(order._id),
            transactionId: txnId,
            amount: Number(order.totalPrice ?? order.amount ?? 0),
          })
        ).catch(() => {});
      }
    }

    return res.status(200).json({
      paid,
      orderId: order?._id?.toString() || session.metadata?.orderId || null,
    });
  } catch (err) {
    console.error("Stripe verify error:", err);
    return res.status(500).json({ paid: false, message: "Verification failed" });
  }
});

router.post("/refund", verifyBetterAuth, async (req, res) => {
  try {
    const db = getDb(req);
    if (!db) return res.status(503).json({ message: "Database unavailable" });

    const { orderId, reason = "Refund requested" } = req.body || {};
    if (!orderId || !ObjectId.isValid(String(orderId))) {
      return res.status(400).json({ message: "Valid orderId is required" });
    }

    const order = await db.collection("orders").findOne({ _id: new ObjectId(String(orderId)) });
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
      return res.status(409).json({ message: "Already refunded" });
    }

    let stripeRefund = null;
    if (order.paymentStatus === "paid") {
      const stripe = getStripe();
      const pi =
        order.paymentIntentId ||
        (String(order.transactionId || "").startsWith("pi_")
          ? String(order.transactionId)
          : null);
      if (stripe && pi) {
        stripeRefund = await stripe.refunds.create({
          payment_intent: pi,
          reason: "requested_by_customer",
          metadata: { orderId: String(order._id) },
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
          refundReason: String(reason),
          refundedAt: now,
          updatedAt: now,
        },
      }
    );

    if (order.listingId) {
      await db.collection("listings").updateOne(buildIdQuery(order.listingId), {
        $set: { status: "active", isSold: false, updatedAt: now },
      });
    }

    return res.status(200).json({ message: "Refund processed", refund: stripeRefund });
  } catch (err) {
    return res.status(500).json({ message: "Refund failed", error: err.message });
  }
});

router.post("/", verifyBetterAuth, handleCreatePayment);
router.get("/my-payments", verifyBetterAuth, handleGetMyPayments);
router.get("/all", verifyBetterAuth, verifyAdmin, handleGetAllPayments);
router.get("/:id", verifyBetterAuth, handleGetPaymentById);
router.patch("/:id/status", verifyBetterAuth, verifyAdmin, handleUpdatePaymentStatus);

export default router;