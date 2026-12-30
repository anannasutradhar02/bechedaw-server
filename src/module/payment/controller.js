import { ObjectId } from "mongodb";
import {
  createPayment,
  generateTransactionId,
  getAllPayments,
  getPaymentById,
  getPaymentByTransactionId,
  getPaymentsByUser,
  updatePaymentStatus,
} from "./model.js";

const getDbInstance = (req) => req.db || req.app?.locals?.db;

const BLOCKED_ORDER_STATUSES = ["cancelled", "canceled", "invalid", "refunded"];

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

async function restoreListingAvailability(db, listingId) {
  if (!db || !listingId) return;
  const query = buildIdQuery(listingId);
  const listingStr = String(listingId);

  const activePaidOrder = await db.collection("orders").findOne({
    listingId: {
      $in: [listingStr, ObjectId.isValid(listingStr) ? new ObjectId(listingStr) : listingStr],
    },
    paymentStatus: "paid",
    status: { $nin: ["cancelled", "refunded"] },
  });
  if (activePaidOrder) return;

  await db.collection("listings").updateOne(
    { ...query, status: "sold" },
    {
      $set: {
        status: "active",
        isSold: false,
        updatedAt: new Date(),
      },
      $unset: { soldAt: "", buyerId: "", buyerEmail: "" },
    }
  );
}

export async function handleCreatePayment(req, res) {
  try {
    const db = getDbInstance(req);
    if (!db) {
      return res.status(500).json({ message: "Database connection unavailable" });
    }

    const { orderId, method = "card", transactionId = null } = req.body || {};
    if (!orderId) {
      return res.status(400).json({ message: "orderId is required" });
    }

    const orderQuery = ObjectId.isValid(orderId)
      ? { _id: new ObjectId(orderId) }
      : { _id: orderId };

    const order = await db.collection("orders").findOne(orderQuery);
    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }

    const orderStatus = String(order.status || "").toLowerCase();
    if (BLOCKED_ORDER_STATUSES.includes(orderStatus)) {
      return res
        .status(400)
        .json({ message: "Cannot initiate payment for a cancelled or invalid order" });
    }

    const userId = String(req.user?.id || req.user?.sub || "");
    if (String(order.buyerId) !== userId && req.user?.role !== "admin") {
      return res.status(403).json({ message: "Not authorized to pay for this order" });
    }

    if (order.paymentStatus === "paid") {
      return res.status(409).json({ message: "Order is already paid" });
    }

    const existingPaid = await db.collection("payments").findOne({
      orderId: String(order._id),
      status: "paid",
    });
    if (existingPaid) {
      return res
        .status(409)
        .json({ message: "A successful payment already exists for this order" });
    }

    const finalAmount = Number(order.totalPrice ?? order.amount ?? 0);
    if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
      return res.status(400).json({ message: "Invalid order amount" });
    }

    const txnId = transactionId ? String(transactionId).trim() : generateTransactionId("PAY");
    const duplicateTxn = await getPaymentByTransactionId(db, txnId);
    if (duplicateTxn) {
      return res.status(409).json({ message: "Duplicate transactionId" });
    }

    const status = transactionId ? "paid" : "pending";
    const paymentData = {
      orderId: String(order._id),
      userId,
      sellerId: order.sellerId ? String(order.sellerId) : null,
      buyerName: order.buyerName || req.user?.name || null,
      buyerEmail: order.buyerEmail || req.user?.email || null,
      sellerName: order.sellerName || null,
      listingTitle: order.listingTitle || null,
      amount: finalAmount,
      method: String(method || "card").toLowerCase(),
      transactionId: txnId,
      status,
    };

    const { insertedId, payment } = await createPayment(db, paymentData);

    if (status === "paid") {
      await db.collection("orders").updateOne(orderQuery, {
        $set: {
          paymentStatus: "paid",
          status: "confirmed",
          transactionId: txnId,
          paidAt: new Date(),
          updatedAt: new Date(),
        },
      });

      if (order.listingId) {
        await markListingAsSold(db, order.listingId, {
          buyerId: order.buyerId,
          buyerEmail: order.buyerEmail,
        });
      }
    }

    return res.status(201).json({
      message: "Payment record created",
      paymentId: insertedId,
      payment,
    });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to create payment", error: error.message });
  }
}

export async function handleGetMyPayments(req, res) {
  try {
    const db = getDbInstance(req);
    const userId = String(req.user?.id || req.user?.sub || "");
    const payments = await getPaymentsByUser(db, userId);
    return res.status(200).json({ payments });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to fetch payments", error: error.message });
  }
}

export async function handleGetAllPayments(req, res) {
  try {
    const db = getDbInstance(req);
    const payments = await getAllPayments(db);
    return res.status(200).json({ payments });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to fetch all payments", error: error.message });
  }
}

export async function handleGetPaymentById(req, res) {
  try {
    const db = getDbInstance(req);
    const payment = await getPaymentById(db, req.params.id);
    if (!payment) {
      return res.status(404).json({ message: "Payment not found" });
    }

    const userId = String(req.user?.id || req.user?.sub || "");
    const isAdmin = req.user?.role === "admin";
    const isOwner = String(payment.userId) === userId;

    if (!isAdmin && !isOwner) {
      return res.status(403).json({ message: "Not authorized to view this payment" });
    }

    return res.status(200).json({ payment });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to fetch payment", error: error.message });
  }
}

export async function handleUpdatePaymentStatus(req, res) {
  try {
    const db = getDbInstance(req);
    if (!db) {
      return res.status(500).json({ message: "Database connection unavailable" });
    }

    const status = String(req.body?.status || "").trim().toLowerCase();
    const transactionId = req.body?.transactionId;
    const allowedStatuses = ["pending", "paid", "failed", "refunded"];
    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({ message: "Invalid payment status" });
    }

    const existingPayment = await getPaymentById(db, req.params.id);
    if (!existingPayment) {
      return res.status(404).json({ message: "Payment not found" });
    }

    const currentStatus = String(
      existingPayment.status || existingPayment.paymentStatus || ""
    ).toLowerCase();
    if (currentStatus === "paid" && status !== "refunded") {
      return res.status(200).json({
        message: "Payment is already paid",
        payment: existingPayment,
      });
    }

    const updatedPayment = await updatePaymentStatus(
      db,
      req.params.id,
      status,
      transactionId
    );
    if (!updatedPayment) {
      return res.status(404).json({ message: "Payment not found" });
    }

    if (updatedPayment.orderId) {
      const orderQuery = ObjectId.isValid(updatedPayment.orderId)
        ? { _id: new ObjectId(updatedPayment.orderId) }
        : { _id: updatedPayment.orderId };
      const orderDoc = await db.collection("orders").findOne(orderQuery);

      if (status === "paid") {
        await db.collection("orders").updateOne(orderQuery, {
          $set: {
            paymentStatus: "paid",
            status: "confirmed",
            transactionId: updatedPayment.transactionId,
            paidAt: new Date(),
            updatedAt: new Date(),
          },
        });
        if (orderDoc?.listingId) {
          await markListingAsSold(db, orderDoc.listingId, {
            buyerId: orderDoc.buyerId,
            buyerEmail: orderDoc.buyerEmail,
          });
        }
      } else if (status === "refunded") {
        await db.collection("orders").updateOne(orderQuery, {
          $set: {
            paymentStatus: "refunded",
            status: "refunded",
            updatedAt: new Date(),
          },
        });
        if (orderDoc?.listingId) {
          await restoreListingAvailability(db, orderDoc.listingId);
        }
      } else if (status === "failed") {
        await db.collection("orders").updateOne(orderQuery, {
          $set: { paymentStatus: "failed", updatedAt: new Date() },
        });
      }
    }

    return res
      .status(200)
      .json({ message: "Payment status updated", payment: updatedPayment });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to update payment status", error: error.message });
  }
}