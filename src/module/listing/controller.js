import {
  createListing,
  deleteListingById,
  findAllListings,
  findListingById,
  updateListingById,
} from "./model.js";

const ALLOWED_STATUSES = ["pending", "approved", "active", "inactive", "rejected", "sold"];

export async function getListings(req, res) {
  try {
    const filter = {};
    const includeAll =
      String(req.query.includeAll || "").toLowerCase() === "true";
    const includeSold =
      String(req.query.includeSold || "").toLowerCase() === "true";

    if (req.query.category && String(req.query.category).toLowerCase() !== "all") {
      filter.category = String(req.query.category).trim().toLowerCase();
    }

    if (!includeAll) {
      if (req.query.status) {
        if (Array.isArray(req.query.status)) {
          const statuses = req.query.status
            .map((s) => String(s).trim().toLowerCase())
            .filter((s) => s && s !== "all");
          if (statuses.length > 0) {
            filter.status = { $in: statuses };
          }
        } else {
          const normalizedStatus = String(req.query.status).trim().toLowerCase();
          if (normalizedStatus === "approved" || normalizedStatus === "active") {
            filter.status = includeSold
              ? { $in: ["approved", "active", "sold"] }
              : { $in: ["approved", "active"] };
          } else if (normalizedStatus !== "all") {
            filter.status = normalizedStatus;
          }
        }
      } else {
        filter.status = includeSold
          ? { $in: ["approved", "active", "sold"] }
          : { $in: ["approved", "active"] };
      }
    }

    if (req.query.sellerEmail) {
      filter.sellerEmail = String(req.query.sellerEmail).trim().toLowerCase();
    }

    if (req.query.q) {
      filter.title = { $regex: String(req.query.q).trim(), $options: "i" };
    }

    const listings = await findAllListings(filter);
    res.status(200).json({ listings });
  } catch (error) {
    console.error("Failed to fetch listings:", error);
    res.status(500).json({ message: "Failed to fetch listings" });
  }
}

export async function getListingById(req, res) {
  try {
    const listing = await findListingById(req.params.id);

    if (!listing) {
      return res.status(404).json({ message: "Listing not found" });
    }

    res.status(200).json({ listing });
  } catch (error) {
    console.error("Failed to fetch listing:", error);
    res.status(500).json({ message: "Failed to fetch listing" });
  }
}

export async function createNewListing(req, res) {
  try {
    const { title, price, category, description, image, condition, location, images } =
      req.body;

    if (!title || price === undefined || !category) {
      return res.status(400).json({
        message: "title, price, and category are required",
      });
    }

    const numericPrice = Number(price);
    if (Number.isNaN(numericPrice) || numericPrice < 0) {
      return res.status(400).json({
        message: "price must be a valid non-negative number",
      });
    }

    const normalizedEmail = req.user?.email
      ? String(req.user.email).trim().toLowerCase()
      : null;

    const normalizedImages = Array.isArray(images)
      ? images.map((src) => String(src).trim()).filter(Boolean)
      : image
        ? [String(image).trim()]
        : [];

    const sellerId = req.user?.sub || req.user?.id || req.user?._id || null;

    const listing = await createListing({
      title: String(title).trim(),
      price: numericPrice,
      category: String(category).trim().toLowerCase(),
      description: description ? String(description).trim() : "",
      image: normalizedImages[0] || "",
      images: normalizedImages,
      condition: condition ? String(condition).trim().toLowerCase() : "used",
      location: location ? String(location).trim() : "Bangladesh",
      sellerId,
      userId: sellerId,
      sellerEmail: normalizedEmail,
      sellerName: req.user?.name || "Seller",
      status: "pending",
      isApproved: false,
      isFeatured: false,
      isSold: false,
      views: 0,
    });

    res.status(201).json({ listing });
  } catch (error) {
    console.error("Failed to create listing:", error);
    res.status(500).json({ message: "Failed to create listing" });
  }
}

export async function updateListing(req, res) {
  try {
    const existing = await findListingById(req.params.id);

    if (!existing) {
      return res.status(404).json({ message: "Listing not found" });
    }

    const userEmail = req.user?.email
      ? String(req.user.email).trim().toLowerCase()
      : "";
    const existingEmail = existing.sellerEmail
      ? String(existing.sellerEmail).trim().toLowerCase()
      : "";

    const isOwner = Boolean(existingEmail && existingEmail === userEmail);
    const isAdmin = req.user?.role === "admin";

    if (!isOwner && !isAdmin) {
      return res.status(403).json({
        message: "You can only update your own listing",
      });
    }

    const allowedFields = [
      "title",
      "price",
      "category",
      "description",
      "image",
      "condition",
      "location",
    ];
    const updates = {};

    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        if (field === "price") {
          const numericPrice = Number(req.body[field]);
          if (Number.isNaN(numericPrice) || numericPrice < 0) {
            return res.status(400).json({
              message: "price must be a valid non-negative number",
            });
          }
          updates.price = numericPrice;
        } else if (field === "category" || field === "condition") {
          updates[field] = String(req.body[field]).trim().toLowerCase();
        } else {
          updates[field] = String(req.body[field]).trim();
        }
      }
    }

    if (req.body.images !== undefined) {
      const normalizedImages = Array.isArray(req.body.images)
        ? req.body.images.map((src) => String(src).trim()).filter(Boolean)
        : [];
      updates.images = normalizedImages;
      if (req.body.image === undefined) {
        updates.image = normalizedImages[0] || "";
      }
    }

    if (req.body.status !== undefined) {
      const nextStatus = String(req.body.status).trim().toLowerCase();
      if (!ALLOWED_STATUSES.includes(nextStatus)) {
        return res.status(400).json({ message: "Invalid listing status" });
      }
      if (!isAdmin) {
        return res.status(403).json({
          message: "Only admin can change listing status",
        });
      }
      updates.status = nextStatus === "approved" ? "active" : nextStatus;
      if (nextStatus === "sold") {
        updates.isSold = true;
        updates.soldAt = existing.soldAt || new Date();
      } else if (nextStatus === "approved" || nextStatus === "active") {
        updates.isApproved = true;
        updates.isSold = false;
        updates.approvedAt = existing.approvedAt || new Date();
      }
    }

    const updated = await updateListingById(req.params.id, updates);
    res.status(200).json({ listing: updated });
  } catch (error) {
    console.error("Failed to update listing:", error);
    res.status(500).json({ message: "Failed to update listing" });
  }
}

export async function removeListing(req, res) {
  try {
    const existing = await findListingById(req.params.id);

    if (!existing) {
      return res.status(404).json({ message: "Listing not found" });
    }

    const userEmail = req.user?.email
      ? String(req.user.email).trim().toLowerCase()
      : "";
    const existingEmail = existing.sellerEmail
      ? String(existing.sellerEmail).trim().toLowerCase()
      : "";

    const isOwner = Boolean(existingEmail && existingEmail === userEmail);
    const isAdmin = req.user?.role === "admin";

    if (!isOwner && !isAdmin) {
      return res.status(403).json({
        message: "You can only delete your own listing",
      });
    }

    await deleteListingById(req.params.id);
    res.status(200).json({ message: "Listing deleted successfully" });
  } catch (error) {
    console.error("Failed to delete listing:", error);
    res.status(500).json({ message: "Failed to delete listing" });
  }
}