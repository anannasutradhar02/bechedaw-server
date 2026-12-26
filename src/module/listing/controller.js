import {
  createListing,
  deleteListingById,
  findAllListings,
  findListingById,
  updateListingById,
} from "./model.js";

export async function getListings(req, res) {
  try {
    const filter = {};

    if (req.query.category) {
      filter.category = req.query.category;
    }

    if (req.query.status) {
      filter.status = req.query.status;
    } else if (req.query.all !== "true") {
      filter.status = "active";
    }

    if (req.query.sellerEmail) {
      filter.sellerEmail = req.query.sellerEmail;
    }

    if (req.query.q) {
      filter.title = { $regex: req.query.q, $options: "i" };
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
    const { title, price, category, description, image, condition } = req.body;

    if (!title || price === undefined || !category) {
      return res.status(400).json({
        message: "title, price, and category are required",
      });
    }

    const listing = await createListing({
      title: String(title).trim(),
      price: Number(price),
      category: String(category).trim(),
      description: description ? String(description).trim() : "",
      image: image ? String(image).trim() : "",
      condition: condition ? String(condition).trim() : "used",
      sellerId: req.user?.sub || req.user?.id || null,
      sellerEmail: req.user?.email || null,
      status: "active",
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

    const isOwner =
      existing.sellerEmail && existing.sellerEmail === req.user?.email;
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
      "status",
    ];
    const updates = {};

    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        updates[field] =
          field === "price" ? Number(req.body[field]) : req.body[field];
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

    const isOwner =
      existing.sellerEmail && existing.sellerEmail === req.user?.email;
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