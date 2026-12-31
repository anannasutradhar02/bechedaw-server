import { ObjectId } from "mongodb";
import { mailTemplates, sendBechedawEmail } from "../../config/emailService.js";
import {
  createOrder,
  getAllOrders,
  getOrderById,
  getOrdersByBuyer,
  getOrdersBySeller,
  updateOrderStatus,
} from "./model.js";

const getDbInstance = (req) => req.db || req.app?.locals?.db;

function normalizeId(val) {
  if (!val) return "";
  if (typeof val === "object" && val._bsontype === "ObjectId") return val.toString();
  return String(val).trim();
}

function buildIdQuery(id) {
  const str = String(id || "").trim();
  return ObjectId.isValid(str) ? { _id: new ObjectId(str) } : { _id: str };
}

function isSameUser(recordId, recordEmail, userId, userEmail) {
  const rId = normalizeId(recordId);
  const uId = normalizeId(userId);
  if (rId && uId && rId === uId) return true;
  const rEmail = String(recordEmail || "").trim().toLowerCase();
  const uEmail = String(userEmail || "").trim().toLowerCase();
  return Boolean(rEmail && uEmail && rEmail === uEmail);
}

export async function markListingAsSold(db, listingId, buyerMeta = {}) {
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

export async function restoreListingAvailability(db, listingId) {
  if (!db || !listingId) return;
  const query = buildIdQuery(listingId);
  const listingStr = String(listingId);

  const activePaidOrder = await db.collection("orders").findOne({
    listingId: {
      $in: [
        listingStr,
        ObjectId.isValid(listingStr) ? new ObjectId(listingStr) : listingStr,
      ],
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

export async function handleCreateOrder(req, res) {
  try {
    const db = getDbInstance(req);
    if (!db) {
      return res.status(500).json({ message: "Database connection unavailable" });
    }

    const { listingId, quantity = 1, shippingAddress } = req.body || {};
    if (!listingId) {
      return res.status(400).json({ message: "listingId is required" });
    }

    const query = buildIdQuery(listingId);
    const listing = await db.collection("listings").findOne(query);
    if (!listing) {
      return res.status(404).json({ message: "Listing not found" });
    }

    const listingStatus = String(listing.status || "approved").toLowerCase();
    if (
      listing.isSold === true ||
      ["sold", "rejected", "pending"].includes(listingStatus)
    ) {
      return res
        .status(409)
        .json({ message: "This listing is not available for purchase" });
    }

    const unitPrice = Number(listing.price || 0);
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
      return res.status(400).json({ message: "Invalid listing price" });
    }

    const orderQty = Number(quantity);
    if (!Number.isInteger(orderQty) || orderQty < 1) {
      return res.status(400).json({ message: "quantity must be a positive integer" });
    }

    const buyerId = normalizeId(req.user?.id || req.user?.sub || req.user?._id);
    const buyerEmail = String(req.user?.email || "").trim().toLowerCase();
    const sellerId = normalizeId(listing.sellerId || listing.userId);
    const sellerEmail = String(listing.sellerEmail || "").trim().toLowerCase();

    if (isSameUser(sellerId, sellerEmail, buyerId, buyerEmail)) {
      return res.status(400).json({ message: "You cannot buy your own listing" });
    }

    const totalPrice = unitPrice * orderQty;

    const orderData = {
      listingId: String(listing._id),
      listingTitle: listing.title || "",
      sellerId,
      sellerEmail,
      buyerId,
      buyerEmail,
      buyerName: req.user?.name || null,
      quantity: orderQty,
      totalPrice,
      amount: totalPrice,
      shippingAddress: shippingAddress || "",
      status: "pending",
      paymentStatus: "unpaid",
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const result = await createOrder(db, orderData);
    const orderId = String(result.insertedId);

    if (buyerEmail) {
      sendBechedawEmail(
        mailTemplates.orderCreated({
          buyerEmail,
          orderId,
          listingTitle: orderData.listingTitle || "Marketplace Item",
          totalPrice,
        })
      ).catch(() => {});
    }

    return res.status(201).json({
      message: "Order created successfully",
      orderId: result.insertedId,
      order: { _id: result.insertedId, ...orderData },
    });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to create order", error: error.message });
  }
}

export async function handleGetMyOrders(req, res) {
  try {
    const db = getDbInstance(req);
    const buyerId = normalizeId(req.user?.id || req.user?.sub || req.user?._id);
    const buyerEmail = String(req.user?.email || "").trim().toLowerCase();
    const orders = await getOrdersByBuyer(db, buyerId, buyerEmail);
    return res.status(200).json({ orders });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to fetch orders", error: error.message });
  }
}

export async function handleGetSellerOrders(req, res) {
  try {
    const db = getDbInstance(req);
    const sellerId = normalizeId(req.user?.id || req.user?.sub || req.user?._id);
    const sellerEmail = String(req.user?.email || "").trim().toLowerCase();
    const orders = await getOrdersBySeller(db, sellerId, sellerEmail);
    return res.status(200).json({ orders });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to fetch seller orders", error: error.message });
  }
}

export async function handleGetAllOrders(req, res) {
  try {
    const db = getDbInstance(req);
    const orders = await getAllOrders(db);
    return res.status(200).json({ orders });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to fetch all orders", error: error.message });
  }
}

export async function handleGetOrderById(req, res) {
  try {
    const db = getDbInstance(req);
    const order = await getOrderById(db, req.params.id);
    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }

    const userId = normalizeId(req.user?.id || req.user?.sub || req.user?._id);
    const userEmail = String(req.user?.email || "").trim().toLowerCase();
    const isAdmin = req.user?.role === "admin";
    const isBuyer = isSameUser(order.buyerId, order.buyerEmail, userId, userEmail);
    const isSeller = isSameUser(order.sellerId, order.sellerEmail, userId, userEmail);

    if (!isAdmin && !isBuyer && !isSeller) {
      return res.status(403).json({ message: "Not authorized to view this order" });
    }

    return res.status(200).json({ order });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to fetch order", error: error.message });
  }
}

export async function handleCancelOrder(req, res) {
  try {
    const db = getDbInstance(req);
    const { id } = req.params;

    if (!db) {
      return res.status(500).json({ message: "Database connection unavailable" });
    }
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid order ID" });
    }

    const ordersCol = db.collection("orders");
    const order = await ordersCol.findOne({ _id: new ObjectId(id) });
    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }

    const userId = normalizeId(req.user?.id || req.user?.sub || req.user?._id);
    const userEmail = String(req.user?.email || "").trim().toLowerCase();
    const isAdmin = req.user?.role === "admin";
    const isBuyer = isSameUser(order.buyerId, order.buyerEmail, userId, userEmail);

    if (!isAdmin && !isBuyer) {
      return res.status(403).json({ message: "You can only cancel your own order" });
    }

    if (order.paymentStatus === "paid") {
      return res.status(400).json({ message: "Paid orders cannot be cancelled" });
    }

    if (order.status === "cancelled") {
      return res.status(200).json({ message: "Order is already cancelled", order });
    }

    await ordersCol.updateOne(
      { _id: new ObjectId(id) },
      {
        $set: {
          status: "cancelled",
          cancelledAt: new Date(),
          updatedAt: new Date(),
        },
      }
    );

    if (order.listingId) {
      await restoreListingAvailability(db, order.listingId);
    }

    const updatedOrder = await ordersCol.findOne({ _id: new ObjectId(id) });
    return res.status(200).json({ message: "Order cancelled", order: updatedOrder });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to cancel order", error: error.message });
  }
}

export async function handleDeliverOrder(req, res) {
  try {
    const db = getDbInstance(req);
    const { id } = req.params;

    if (!db) {
      return res.status(500).json({ message: "Database connection unavailable" });
    }
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid order ID" });
    }

    const ordersCol = db.collection("orders");
    const order = await ordersCol.findOne({ _id: new ObjectId(id) });
    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }

    const userId = normalizeId(req.user?.id || req.user?.sub || req.user?._id);
    const userEmail = String(req.user?.email || "").trim().toLowerCase();
    const isAdmin = req.user?.role === "admin";
    const isBuyer = isSameUser(order.buyerId, order.buyerEmail, userId, userEmail);

    if (!isAdmin && !isBuyer) {
      return res
        .status(403)
        .json({ message: "Only the buyer can mark this order as delivered" });
    }

    const currentStatus = String(order.status || "").toLowerCase();
    if (currentStatus === "delivered" || currentStatus === "completed") {
      return res.status(200).json({ message: "Order is already delivered", order });
    }
    if (currentStatus === "cancelled" || currentStatus === "refunded") {
      return res.status(400).json({
        message: "Cancelled or refunded orders cannot be delivered",
      });
    }
    if (!["confirmed", "shipped"].includes(currentStatus)) {
      return res.status(400).json({
        message: "Order can only be marked delivered after confirmation or shipment",
      });
    }

    const now = new Date();
    await ordersCol.updateOne(
      { _id: new ObjectId(id) },
      { $set: { status: "delivered", deliveredAt: now, updatedAt: now } }
    );

    if (order.listingId) {
      await markListingAsSold(db, order.listingId, {
        buyerId: order.buyerId,
        buyerEmail: order.buyerEmail,
      });
    }

    const updatedOrder = await ordersCol.findOne({ _id: new ObjectId(id) });
    return res
      .status(200)
      .json({ message: "Order marked as delivered", order: updatedOrder });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to mark order as delivered", error: error.message });
  }
}

export async function handleUpdateOrderStatus(req, res) {
  try {
    const db = getDbInstance(req);
    if (!db) {
      return res.status(500).json({ message: "Database connection unavailable" });
    }

    const status = String(req.body?.status || "").trim().toLowerCase();
    const allowedStatuses = [
      "pending",
      "confirmed",
      "shipped",
      "delivered",
      "completed",
      "cancelled",
      "refunded",
    ];
    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({ message: "Invalid order status" });
    }

    const existing = await getOrderById(db, req.params.id);
    if (!existing) {
      return res.status(404).json({ message: "Order not found" });
    }

    const userId = normalizeId(req.user?.id || req.user?.sub || req.user?._id);
    const userEmail = String(req.user?.email || "").trim().toLowerCase();
    const isAdmin = req.user?.role === "admin";
    const isBuyer = isSameUser(existing.buyerId, existing.buyerEmail, userId, userEmail);
    const isSeller = isSameUser(
      existing.sellerId,
      existing.sellerEmail,
      userId,
      userEmail
    );

    if (!isAdmin && !isBuyer && !isSeller) {
      return res.status(403).json({ message: "Not authorized to update this order" });
    }

    const currentStatus = String(existing.status || "").toLowerCase();
    if (["cancelled", "refunded"].includes(currentStatus) && !isAdmin) {
      return res.status(400).json({
        message: "Cannot transition a cancelled or refunded order",
      });
    }

    if (status === "pending" && !isAdmin) {
      return res.status(403).json({ message: "Only admin can reset order to pending" });
    }
    if (status === "confirmed" && !isSeller && !isAdmin) {
      return res.status(403).json({ message: "Only seller or admin can confirm an order" });
    }
    if (status === "refunded" && !isAdmin) {
      return res.status(403).json({ message: "Only admin can mark order as refunded" });
    }
    if (status === "cancelled" && !isBuyer && !isSeller && !isAdmin) {
      return res.status(403).json({ message: "Not authorized to cancel this order" });
    }
    if (status === "completed" && !isBuyer && !isAdmin) {
      return res
        .status(403)
        .json({ message: "Only buyer or admin can mark order as completed" });
    }
    if (["shipped", "delivered"].includes(status)) {
      if (!isSeller && !isAdmin) {
        return res
          .status(403)
          .json({ message: "Only seller or admin can update shipping status" });
      }
      if (String(existing.paymentStatus || "").toLowerCase() !== "paid") {
        return res
          .status(400)
          .json({ message: "Order must be paid before shipping or delivery" });
      }
    }

    const updatedOrder = await updateOrderStatus(db, req.params.id, status);
    if (!updatedOrder) {
      return res.status(404).json({ message: "Order not found" });
    }

    const query = buildIdQuery(req.params.id);
    const extraSet = { updatedAt: new Date() };
    if (status === "shipped") extraSet.shippedAt = new Date();
    if (status === "delivered") extraSet.deliveredAt = new Date();
    if (status === "completed") extraSet.completedAt = new Date();

    await db.collection("orders").updateOne(query, { $set: extraSet });

    if (
      existing.listingId &&
      String(existing.paymentStatus || "").toLowerCase() === "paid"
    ) {
      await markListingAsSold(db, existing.listingId, {
        buyerId: existing.buyerId,
        buyerEmail: existing.buyerEmail,
      });
    }

    const finalOrder = await db.collection("orders").findOne(query);
    return res.status(200).json({
      message: "Order status updated",
      order: finalOrder || updatedOrder,
    });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to update order status", error: error.message });
  }
}