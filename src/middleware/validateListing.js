export function validateListingPayload(req, res, next) {
  const body = req.body || {};
  const title = String(body.title || "").trim();
  const category = String(body.category || "").trim();
  const price = Number(body.price);

  const images = Array.isArray(body.images)
    ? body.images.map((u) => String(u || "").trim()).filter(Boolean)
    : body.image
      ? [String(body.image).trim()]
      : [];

  if (title.length < 3) {
    return res.status(400).json({ message: "Listing title must be at least 3 characters" });
  }
  if (!category) {
    return res.status(400).json({ message: "Category is required" });
  }
  if (!Number.isFinite(price) || price <= 0) {
    return res.status(400).json({ message: "Price must be a positive number" });
  }
  if (images.length === 0) {
    return res.status(400).json({ message: "At least one listing image is required" });
  }

  // Price manipulation guard: never accept client-supplied discounted/override totals
  delete req.body.totalPrice;
  delete req.body.finalPrice;
  req.body.title = title;
  req.body.category = category;
  req.body.price = price;
  req.body.images = images;

  return next();
}