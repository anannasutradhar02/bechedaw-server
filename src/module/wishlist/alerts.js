import { mailTemplates, sendBechedawEmail } from "../../config/emailService.js";

export async function notifyWishlistPriceDrop(db, listing, oldPrice, newPrice) {
  if (!db || !listing?._id) {
    return { notified: 0 };
  }

  const prev = Number(oldPrice);
  const next = Number(newPrice);
  if (!Number.isFinite(prev) || !Number.isFinite(next) || next >= prev) {
    return { notified: 0 };
  }

  const listingIdStr = String(listing._id);
  const savedItems = await db
    .collection("wishlist")
    .find({ $or: [{ listingId: listingIdStr }, { listingId: listing._id }] })
    .toArray();

  if (!savedItems.length) return { notified: 0 };

  const now = new Date();
  const notifications = savedItems.map((item) => ({
    userId: item.userId || null,
    userEmail: item.userEmail || "",
    type: "price_drop",
    listingId: listingIdStr,
    title: listing.title,
    oldPrice: prev,
    newPrice: next,
    read: false,
    createdAt: now,
  }));

  await db.collection("notifications").insertMany(notifications);

  await Promise.allSettled(
    savedItems
      .filter((item) => item.userEmail)
      .map((item) =>
        sendBechedawEmail(
          mailTemplates.priceDrop({
            userEmail: item.userEmail,
            title: listing.title,
            oldPrice: prev,
            newPrice: next,
            listingId: listingIdStr,
          })
        )
      )
  );

  return { notified: savedItems.length };
}