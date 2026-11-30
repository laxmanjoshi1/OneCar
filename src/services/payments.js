import { api } from "./api";

function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = "https://checkout.razorpay.com/v1/checkout.js"; el.onload = resolve;
    el.onerror = () => reject(new Error("Could not load the payment window. Check your connection."));
    document.body.appendChild(el);
  });
}
// Opens Razorpay Checkout (UPI / cards / netbanking). Resolves true only after the server verified the signature.
export async function payWithRazorpay(booking) {
  await loadRazorpay();
  return new Promise((resolve, reject) => {
    const rzp = new window.Razorpay({
      key: booking.razorpay.key_id, order_id: booking.razorpay.order_id, amount: booking.razorpay.amount, currency: "INR",
      name: "OneCar", description: `Booking ${booking.booking_reference}`,
      prefill: { name: booking.customer_name, contact: booking.customer_phone, email: booking.customer_email || "" },
      theme: { color: "#14211d" },
      handler: async (response) => {
        try { await api("/bookings/payment/verify", { method: "POST", body: JSON.stringify({ booking_reference: booking.booking_reference, ...response }) }); resolve(true); }
        catch (err) { reject(err); }
      },
      modal: { ondismiss: () => resolve(false) },
    });
    rzp.on("payment.failed", () => resolve(false));
    rzp.open();
  });
}
