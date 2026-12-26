import {
  createOrder,
  getAllOrders,
  getOrderById,
  getOrdersByBuyer,
  getOrdersBySeller,
  updateOrderStatus,
} from "./model.js";

export async function handleCreateOrder(req, res) {
  try {
    const { listingId, sellerId, quantity = 1, totalPrice, shippingAddress } = req.body;
    if (!listingId || !sellerId || !totalPrice) {
      return res.status(400).json({ message: "listingId, sellerId, and totalPrice are required" });
    }

    const orderData = {
      listingId,
      sellerId,
      buyerId: req.user?.id || req.user?.sub,
      quantity,
      totalPrice,
      shippingAddress: shippingAddress || {},
      status: "pending",
    };

    const result = await createOrder(req.db, orderData);
    res.status(201).json({
      message: "Order created successfully",
      orderId: result.insertedId,
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to create order", error: error.message });
  }
}

export async function handleGetMyOrders(req, res) {
  try {
    const buyerId = req.user?.id || req.user?.sub;
    const orders = await getOrdersByBuyer(req.db, buyerId);
    res.status(200).json({ orders });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch orders", error: error.message });
  }
}

export async function handleGetSellerOrders(req, res) {
  try {
    const sellerId = req.user?.id || req.user?.sub;
    const orders = await getOrdersBySeller(req.db, sellerId);
    res.status(200).json({ orders });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch seller orders", error: error.message });
  }
}

export async function handleGetAllOrders(req, res) {
  try {
    const orders = await getAllOrders(req.db);
    res.status(200).json({ orders });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch all orders", error: error.message });
  }
}

export async function handleGetOrderById(req, res) {
  try {
    const order = await getOrderById(req.db, req.params.id);
    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }
    res.status(200).json({ order });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch order", error: error.message });
  }
}

export async function handleUpdateOrderStatus(req, res) {
  try {
    const { status } = req.body;
    const allowedStatuses = ["pending", "confirmed", "shipped", "delivered", "cancelled"];
    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({ message: "Invalid order status" });
    }

    const updatedOrder = await updateOrderStatus(req.db, req.params.id, status);
    if (!updatedOrder) {
      return res.status(404).json({ message: "Order not found" });
    }
    res.status(200).json({ message: "Order status updated", order: updatedOrder });
  } catch (error) {
    res.status(500).json({ message: "Failed to update order status", error: error.message });
  }
}