import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../services/api";
import { payWithRazorpay } from "../services/payments";
import LiveMap from "../components/LiveMap";

const INFO = {
  awaiting_payment: ["💳", "Waiting for payment", "Complete the online payment and we'll start looking for a driver."],
  searching: ["🔎", "Finding you a driver…", "Nearby drivers are being notified. This page updates by itself — keep it open."],
  accepted: ["🚕", "Driver is on the way", "Share the PIN below with your driver to start the ride."],
  arrived: ["📍", "Your driver has arrived", "Tell the driver your PIN to start the ride."],
  ongoing: ["🛣️", "Ride in progress", "Enjoy the ride. You can watch the live location below."],
  completed: ["🏁", "Ride completed", "Thank you for riding with OneCar."],
  cancelled: ["⚠️", "This ride was cancelled", "If you paid online, a refund will be arranged by our team."],
  expired: ["⌛", "No driver was available", "You have not been charged. Please book again."],
};
const PAY = { pending_cash: "Cash to driver", pending: "Awaiting online payment", paid: "Paid", failed: "Payment failed", refund_due: "Refund due" };
const LIVE = ["awaiting_payment", "searching", "accepted", "arrived", "ongoing"];
const when = iso => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: true }) + " IST";
const readSaved = () => { try { return JSON.parse(localStorage.getItem("onecar_my_bookings") || "[]"); } catch { return []; } };

export default function TrackBooking() {
  const [params] = useSearchParams();
  const [reference, setReference] = useState(params.get("ref") || "");
  const [phone, setPhone] = useState(params.get("phone") || "");
  const [booking, setBooking] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [eta, setEta] = useState(null);
  const [, setTick] = useState(0);
  const [saved] = useState(readSaved);
  const skew = useRef(0), creds = useRef({ ref: "", phone: "" });

  const load = useCallback(async (ref, ph, quiet) => {
    if (!quiet) { setBusy(true); setError(""); }
    try {
      const r = await api(`/bookings/track?reference=${encodeURIComponent(ref.trim())}&phone=${encodeURIComponent(ph.trim())}`);
      creds.current = { ref, phone: ph };
      skew.current = new Date(r.data.server_time).getTime() - Date.now();   // compare the driver's timestamp with the server's clock, not the phone's
      setBooking(r.data); setError("");
    } catch (e) { if (!quiet) { setBooking(null); setError(e.message); } }
    finally { if (!quiet) setBusy(false); }
  }, []);

  useEffect(() => { if (params.get("ref") && params.get("phone")) load(params.get("ref"), params.get("phone")); }, [params, load]);

  // Live polling: every 4 s while the ride is in progress (and the tab is visible), refreshed instantly when you come back to the tab.
  const status = booking?.status, bookingRef = booking?.booking_reference;
  useEffect(() => {
    if (!status || !LIVE.includes(status)) return;
    let stop = false, timer;
    const tick = async () => { if (!document.hidden) await load(creds.current.ref, creds.current.phone, true); if (!stop) timer = setTimeout(tick, 4000); };
    timer = setTimeout(tick, 4000);
    const onVisible = () => { if (!document.hidden) load(creds.current.ref, creds.current.phone, true); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { stop = true; clearTimeout(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [bookingRef, status, load]);
  useEffect(() => { const t = setInterval(() => setTick(x => x + 1), 1000); return () => clearInterval(t); }, []);   // keeps "updated Ns ago" fresh

  async function cancel() {
    if (!window.confirm("Cancel this ride?")) return;
    try { await api("/bookings/cancel", { method: "POST", body: JSON.stringify({ booking_reference: booking.booking_reference, phone: creds.current.phone }) }); await load(creds.current.ref, creds.current.phone, true); }
    catch (e) { setError(e.message); }
  }
  async function payNow() {
    try { const paid = await payWithRazorpay({ ...booking, booking_reference: booking.booking_reference }); if (paid) await load(creds.current.ref, creds.current.phone, true); }
    catch (e) { setError(e.message); }
  }

  const b = booking, info = b && INFO[b.status];
  const loc = b?.driver_location, age = loc ? Math.max(0, Math.round((Date.now() + skew.current - new Date(loc.updated_at).getTime()) / 1000)) : null;
  const pickup = b ? [b.pickup_lat, b.pickup_lng] : null, drop = b ? [b.destination_lat, b.destination_lng] : null;
  const target = b?.status === "ongoing" ? "destination" : "pickup";
  const onRoute = useCallback(r => setEta(r), []);
  const showMap = b && ["searching", "accepted", "arrived", "ongoing"].includes(b.status);

  return <main className="admin-auth-page track-page"><div className="admin-auth-card track-card">
    <Link className="admin-brand" to="/">↗ onecar<span>.</span></Link>
    <p className="admin-eyebrow">TRACK YOUR RIDE</p><h1>{b ? b.booking_reference : "Where is my ride?"}</h1>
    {!b && <>
      <p className="admin-muted">Enter the booking reference and the mobile number you booked with.</p>
      {error && <div className="admin-error" role="alert">{error}</div>}
      <form onSubmit={e => { e.preventDefault(); load(reference, phone); }} className="track-form">
        <label>Booking reference<input value={reference} onChange={e => setReference(e.target.value.toUpperCase())} placeholder="OC-XXXXXXXXXX" required /></label>
        <label>Mobile number<input value={phone} onChange={e => setPhone(e.target.value)} inputMode="tel" placeholder="98XXXXXXXX" required /></label>
        <button className="admin-primary" disabled={busy}>{busy ? "Looking…" : "Track ride →"}</button>
      </form>
      {saved.length > 0 && <div className="track-saved"><small>Your recent bookings</small>{saved.map(s => <button key={s.ref} type="button" className="admin-secondary" onClick={() => { setReference(s.ref); setPhone(s.phone); load(s.ref, s.phone); }}>{s.ref}</button>)}</div>}
    </>}

    {b && <>
      {error && <div className="admin-error" role="alert">{error}</div>}
      <div className={`track-status ${b.status}`}><span className="track-emoji">{info[0]}</span><div><strong>{info[1]}</strong><p>{b.status_reason && ["cancelled", "expired"].includes(b.status) ? b.status_reason : info[2]}</p></div></div>

      {b.ride_pin && <div className="track-pin"><small>YOUR RIDE PIN — tell it to the driver to start</small><div>{b.ride_pin.split("").map((c, i) => <span key={i}>{c}</span>)}</div></div>}

      {b.driver && <div className="track-driver"><div><strong>{b.driver.name}</strong><br /><small>{b.driver.vehicle_name} · {b.driver.vehicle_registration}</small></div><a className="admin-primary" href={`tel:${b.driver.phone}`}>Call driver</a></div>}

      {["accepted", "arrived", "ongoing"].includes(b.status) && <div className="track-eta">
        {b.status === "arrived" ? <b>Your driver is at the pickup point</b> : eta ? <><b>{eta.minutes} min</b> {target === "destination" ? "to your destination" : "until pickup"} · {eta.km.toFixed(1)} km{eta.approx ? " (approx.)" : ""}</> : <>Waiting for the driver's location…</>}
        {loc && <span className={age > 45 ? "stale" : "fresh"}>{age > 45 ? `Last seen ${age}s ago — the driver's phone may be offline` : age < 3 ? "● Live" : `● Updated ${age}s ago`}</span>}
      </div>}

      {showMap && <LiveMap pickup={pickup} destination={drop} driver={loc && ["accepted", "arrived", "ongoing"].includes(b.status) ? loc : null} target={target} onRoute={onRoute} />}

      <div className="track-details">
        <div><small>From</small><strong>{b.pickup_location}</strong></div>
        <div><small>To</small><strong>{b.destination}</strong></div>
        <div><small>Pickup</small><strong>{b.ride_now ? "Now" : when(b.pickup_at)}</strong></div>
        <div><small>Fare</small><strong>₹{Number(b.total_fare).toLocaleString("en-IN")}</strong></div>
        <div><small>Payment</small><strong>{PAY[b.payment_status] || b.payment_status}</strong></div>
        <div><small>Vehicle</small><strong>{b.vehicle_category}</strong></div>
      </div>

      {b.status === "awaiting_payment" && b.razorpay && <button className="admin-primary" onClick={payNow}>Pay ₹{Number(b.total_fare).toLocaleString("en-IN")} now</button>}
      {["awaiting_payment", "searching", "accepted", "arrived"].includes(b.status) && <button className="admin-secondary track-cancel" onClick={cancel}>Cancel ride</button>}
      <button className="admin-secondary" onClick={() => { setBooking(null); setEta(null); }}>Track another booking</button>
    </>}
    <Link className="admin-back-link" to="/">← Back to OneCar</Link>
  </div></main>;
}
