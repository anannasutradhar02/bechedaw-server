import {
  createPayment,
  getAllPayments,
  getPaymentById,
  getPaymentsByUser,
  updatePaymentStatus,
} from "./model.js";

export async function handleCreatePayment(req, res) {
  try {
    const { orderId, amount, method = "card", transactionId = null } = req.body;
    if (!orderId || !amount) {
      return res.status(400).json({ message: "orderId and amount are required" });
    }

    const paymentData = {
      orderId,
      userId: req.user?.id || req.user?.sub,
      amount: Number(amount),
      method,
      transactionId,
      status: transactionId ? "paid" : "pending",
    };

    const result = await createPayment(req.db, paymentData);
    res.status(201).json({
      message: "Payment record created",
      paymentId: result.insertedId,
    });
  } catch (error) {
    res.status(500).json({ message: "Failed to create payment", error: error.message });
  }
}

export async function handleGetMyPayments(req, res) {
  try {
    const userId = req.user?.id || req.user?.sub;
    const payments = await getPaymentsByUser(req.db, userId);
    res.status(200).json({ payments });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch payments", error: error.message });
  }
}

export async function handleGetAllPayments(req, res) {
  try {
    const payments = await getAllPayments(req.db);
    res.status(200).json({ payments });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch all payments", error: error.message });
  }
}

export async function handleGetPaymentById(req, res) {
  try {
    const payment = await getPaymentById(req.db, req.params.id);
    if (!payment) {
      return res.status(404).json({ message: "Payment not found" });
    }
    res.status(200).json({ payment });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch payment", error: error.message });
  }
}

export async function handleUpdatePaymentStatus(req, res) {
  try {
    const { status, transactionId } = req.body;
    const allowedStatuses = ["pending", "paid", "failed", "refunded"];
    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({ message: "Invalid payment status" });
    }

    const updatedPayment = await updatePaymentStatus(req.db, req.params.id, status, transactionId);
    if (!updatedPayment) {
      return res.status(404).json({ message: "Payment not found" });
    }

    res.status(200).json({ message: "Payment status updated", payment: updatedPayment });
  } catch (error) {
    res.status(500).json({ message: "Failed to update payment status", error: error.message });
  }
}