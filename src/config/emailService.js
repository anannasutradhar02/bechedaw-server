import nodemailer from "nodemailer";

let cachedTransporter = null;

function getTransporter() {
  if (cachedTransporter) return cachedTransporter;

  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (!host || !user || !pass) {
    return null;
  }

  cachedTransporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
  });

  return cachedTransporter;
}

export async function sendBechedawEmail({ to, subject, text, html }) {
  if (!to) return { sent: false, reason: "missing_recipient" };

  const from = process.env.MAIL_FROM || "Bechedaw <no-reply@bechedaw.com>";
  const transporter = getTransporter();

  if (!transporter) {
    console.info("[MAIL-DEV]", { to, subject, text });
    return { sent: true, mode: "console_fallback" };
  }

  await transporter.sendMail({ from, to, subject, text, html });
  return { sent: true, mode: "smtp" };
}

export const mailTemplates = {
  orderCreated: ({ buyerEmail, orderId, listingTitle, totalPrice }) => ({
    to: buyerEmail,
    subject: `Order Confirmed #${orderId} — Bechedaw`,
    text: `Your order for "${listingTitle}" (BDT ${totalPrice}) has been placed.`,
    html: `<p>Your order for <strong>${listingTitle}</strong> (<strong>BDT ${totalPrice}</strong>) has been placed. Order ID: <code>${orderId}</code>.</p>`,
  }),
  paymentSuccess: ({ buyerEmail, orderId, transactionId, amount }) => ({
    to: buyerEmail,
    subject: `Payment Received #${orderId} — Bechedaw`,
    text: `Payment of BDT ${amount} succeeded. Transaction ID: ${transactionId}.`,
    html: `<p>Payment of <strong>BDT ${amount}</strong> succeeded for order <code>${orderId}</code>. Transaction ID: <code>${transactionId}</code>.</p>`,
  }),
  listingDecision: ({ sellerEmail, title, status, reason }) => ({
    to: sellerEmail,
    subject: `Listing ${status.toUpperCase()}: ${title} — Bechedaw`,
    text: `Your listing "${title}" is now ${status}.${reason ? ` Note: ${reason}` : ""}`,
    html: `<p>Your listing <strong>${title}</strong> is now <strong>${status}</strong>.${reason ? `<br/>Note: ${reason}` : ""}</p>`,
  }),
  sellerDecision: ({ userEmail, status, reason }) => ({
    to: userEmail,
    subject: `Seller Application ${status.toUpperCase()} — Bechedaw`,
    text: `Your seller application is ${status}.${reason ? ` Note: ${reason}` : ""}`,
    html: `<p>Your seller application is <strong>${status}</strong>.${reason ? `<br/>Note: ${reason}` : ""}</p>`,
  }),
  priceDrop: ({ userEmail, title, oldPrice, newPrice, listingId }) => ({
    to: userEmail,
    subject: `Price Drop Alert: ${title} — Bechedaw`,
    text: `"${title}" dropped from BDT ${oldPrice} to BDT ${newPrice}.`,
    html: `<p><strong>${title}</strong> dropped from <s>BDT ${oldPrice}</s> to <strong>BDT ${newPrice}</strong>. <a href="/listings/${listingId}">View listing</a></p>`,
  }),
};