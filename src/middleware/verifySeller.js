export function verifySeller(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ message: "Please log in first" });
  }

  if (req.user.role !== "seller" && req.user.role !== "admin") {
    return res.status(403).json({ message: "Seller access is required" });
  }

  if (req.user.role === "seller" && req.user.status === "pending") {
    return res.status(403).json({
      message: "Your seller account is pending admin approval",
    });
  }

  if (req.user.role === "seller" && req.user.status === "suspended") {
    return res.status(403).json({
      message: "Your seller account has been suspended",
    });
  }

  next();
}