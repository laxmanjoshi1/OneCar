import { useEffect, useMemo, useState } from "react";
import { MapContainer, TileLayer, Marker, Polyline, useMap, useMapEvents } from "react-leaflet";
import L from "leaflet";
import { api } from "../services/api";
import { getRoute } from "../services/routing";
import { payWithRazorpay } from "../services/payments";
import "leaflet/dist/leaflet.css";

const MUMBAI = [19.0760, 72.8777];
const VEHICLES = {
  "Comfort Sedan": { base: 100, perKm: 40, multiplier: 1, seats: 3 },
  "Premium SUV": { base: 180, perKm: 58, multiplier: 1, seats: 5 },
  "Executive Class": { base: 300, perKm: 80, multiplier: 1, seats: 3 },
};
const mumbaiParts = (date = new Date()) => Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date).filter(p => p.type !== "literal").map(p => [p.type, p.value]));
const dateString = p => `${p.year}-${p.month}-${p.day}`;
const timeString = p => `${p.hour}:${p.minute}`;
const todayLocal = () => dateString(mumbaiParts());
const defaultPickup = () => mumbaiParts(new Date(Date.now() + 60 * 60 * 1000));
const money = n => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

function MapEvents({ onPoint }) {
  useMapEvents({ click(e) { onPoint([e.latlng.lat, e.latlng.lng]); } });
  return null;
}
function FitRoute({ route }) {
  const map = useMap();
  useEffect(() => { if (route?.coordinates?.length > 1) map.fitBounds(route.coordinates, { padding: [28, 28] }); }, [route, map]);
  return null;
}
function makeIcon(color, label) {
  return L.divIcon({ className: "onecar-map-marker-wrap", html: `<div class="onecar-map-marker ${color}"><span>${label}</span></div>`, iconSize: [30, 38], iconAnchor: [15, 34] });
}
const pickupIcon = makeIcon("pickup", "P");
const destinationIcon = makeIcon("destination", "D");

async function geocode(query) {
  const response = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(query)}`);
  if (!response.ok) throw new Error("Location search is temporarily unavailable. You can select the point directly on the map.");
  const rows = await response.json();
  if (!rows.length) throw new Error("Location not found. Try a nearby landmark or select it on the map.");
  return { label: rows[0].display_name, point: [Number(rows[0].lat), Number(rows[0].lon)] };
}
export default function MapBooking() {
  const [vehicle, setVehicle] = useState("Comfort Sedan");
  const [pickup, setPickup] = useState({ label: "Bandra, Mumbai, Maharashtra, India", point: [19.0600, 72.8360] });
  const [destination, setDestination] = useState({ label: "Gateway of India, Mumbai, Maharashtra, India", point: [18.9220, 72.8347] });
  const [route, setRoute] = useState(null);
  const [routeBusy, setRouteBusy] = useState(false);
  const [locationMode, setLocationMode] = useState("pickup");
  const [searchPickup, setSearchPickup] = useState("Bandra, Mumbai, Maharashtra, India");
  const [searchDestination, setSearchDestination] = useState("Gateway of India, Mumbai, Maharashtra, India");
  const [locationError, setLocationError] = useState("");
  const [routeError, setRouteError] = useState("");
  const [date, setDate] = useState(() => dateString(defaultPickup()));
  const [time, setTime] = useState(() => timeString(defaultPickup()));
  const [customer, setCustomer] = useState({ name: "", phone: "", email: "" });
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [showConfirm, setShowConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [fareRules, setFareRules] = useState(VEHICLES);
  const [onlinePayments, setOnlinePayments] = useState(false);
  const [rideNow, setRideNow] = useState(true);
  const [driversOnline, setDriversOnline] = useState({});

  useEffect(() => {
    api("/pricing/config").then(r => { if (r?.data?.vehicles) setFareRules(prev => ({ ...prev, ...r.data.vehicles })); setOnlinePayments(Boolean(r?.data?.online_payments)); setDriversOnline(r?.data?.drivers_online || {}); }).catch(() => {});
    const onCar = e => { if (VEHICLES[e.detail?.car]) setVehicle(e.detail.car); };
    window.addEventListener("onecar:select-car", onCar);
    return () => window.removeEventListener("onecar:select-car", onCar);
  }, []);

  useEffect(() => {
    let active = true;
    if (!pickup?.point || !destination?.point) { setRoute(null); return; }
    setRouteBusy(true); setRouteError("");
    getRoute(pickup.point, destination.point).then(r => { if (active) setRoute(r); }).catch(e => { if (active) { setRoute(null); setRouteError(e.message); } }).finally(() => { if (active) setRouteBusy(false); });
    return () => { active = false; };
  }, [pickup, destination]);

  const pricing = fareRules[vehicle] || VEHICLES[vehicle];
  const fare = useMemo(() => {
    if (!route || !pricing) return null;
    const base = Number(pricing.base ?? pricing.base_fare ?? 100);
    const perKm = Number(pricing.perKm ?? pricing.per_km ?? 40);
    const multiplier = Number(pricing.multiplier ?? 1);
    return Math.max(0, Math.ceil((base + route.km * perKm) * multiplier));
  }, [route, pricing]);

  async function searchLocation(which) {
    const query = which === "pickup" ? searchPickup : searchDestination;
    if (!query.trim()) return;
    setLocationError("");
    try {
      const found = await geocode(query.trim());
      if (which === "pickup") { setPickup(found); setSearchPickup(found.label); }
      else { setDestination(found); setSearchDestination(found.label); }
    } catch (e) { setLocationError(e.message); }
  }
  function handleMapPoint(point) {
    setLocationError("");
    if (locationMode === "pickup") {
      setPickup({ point, label: `Map point ${point[0].toFixed(5)}, ${point[1].toFixed(5)}` });
      setSearchPickup(`Map point ${point[0].toFixed(5)}, ${point[1].toFixed(5)}`);
      setLocationMode("destination");
    } else {
      setDestination({ point, label: `Map point ${point[0].toFixed(5)}, ${point[1].toFixed(5)}` });
      setSearchDestination(`Map point ${point[0].toFixed(5)}, ${point[1].toFixed(5)}`);
    }
  }
  function validateBooking() {
    if (!route || !fare) return "Wait for a valid road route and fare estimate.";
    if (!customer.name.trim() || !customer.phone.trim()) return "Enter your name and phone number.";
    if (!/^[6-9]\d{9}$/.test(customer.phone.replace(/[\s\-()]/g, "").replace(/^(\+91|91|0)(?=\d{10}$)/, ""))) return "Enter a valid 10-digit Indian mobile number.";
    if (!rideNow) {
      const scheduled = new Date(`${date}T${time}:00+05:30`);
      if (!date || !time || Number.isNaN(scheduled.getTime())) return "Choose a valid pickup date and time.";
      if (scheduled.getTime() < Date.now() + 30 * 60000) return "Scheduled pickups must be at least 30 minutes from now.";
    }
    if (pickup.label === destination.label || (pickup.point[0] === destination.point[0] && pickup.point[1] === destination.point[1])) return "Pickup and destination must be different.";
    return "";
  }
  async function submitBooking(e) {
    e.preventDefault(); setMessage("");
    const validation = validateBooking();
    if (validation) { setMessage(validation); return; }
    setShowConfirm(true);
  }
  async function confirmBooking() {
    setBusy(true); setMessage("");
    const payload = {
      customer_name: customer.name.trim(), customer_phone: customer.phone.trim(), customer_email: customer.email.trim() || null,
      vehicle_category: vehicle, pickup_location: pickup.label, destination: destination.label,
      pickup_lat: pickup.point[0], pickup_lng: pickup.point[1], destination_lat: destination.point[0], destination_lng: destination.point[1],
      distance_km: Number(route.km.toFixed(3)), duration_minutes: route.minutes, ride_now: rideNow, pickup_date: date, pickup_time: time,
      payment_method: paymentMethod
    };
    try {
      const saved = await api("/bookings", { method: "POST", body: JSON.stringify(payload) });
      const booking = saved?.data || saved;
      if (paymentMethod === "online" && booking.razorpay) {
        try {
          const paid = await payWithRazorpay(booking);
          booking.payment_status = paid ? "paid" : "pending";
          if (!paid) booking.paymentNote = "Payment was not completed. Your request is saved; our team will contact you, or you can pay the driver in cash.";
        } catch (err) { booking.paymentNote = err.message; }
      }
      try { const saved = JSON.parse(localStorage.getItem("onecar_my_bookings") || "[]").filter(x => x.ref !== booking.booking_reference); saved.unshift({ ref: booking.booking_reference, phone: booking.customer_phone }); localStorage.setItem("onecar_my_bookings", JSON.stringify(saved.slice(0, 10))); } catch { /* storage unavailable */ }
      // Go straight to live tracking: driver search, PIN and map are all there.
      window.location.assign(`/track?ref=${encodeURIComponent(booking.booking_reference)}&phone=${encodeURIComponent(booking.customer_phone || customer.phone)}`);
      return;
    } catch (err) { setMessage(err.message || "Unable to create the booking."); setShowConfirm(false); }
    finally { setBusy(false); }
  }

  return <section className="booking-wrap map-booking-wrap" id="booking"><div className="container">
    <form className="booking map-booking" onSubmit={submitBooking}>
      <div className="booking-top"><div><div className="booking-title">Where would you like to go?</div><div className="sub">Choose real road routes and get a distance-based fare in ₹.</div></div>
      </div>
      <div className="map-location-grid">
        <div className="field"><label htmlFor="pickup-search">Pickup location</label><div className="map-search-row"><input id="pickup-search" value={searchPickup} onChange={e=>setSearchPickup(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();searchLocation("pickup");}}} placeholder="Search pickup location"/><button type="button" onClick={()=>searchLocation("pickup")}>Find</button></div></div>
        <div className="field"><label htmlFor="destination-search">Destination</label><div className="map-search-row"><input id="destination-search" value={searchDestination} onChange={e=>setSearchDestination(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();searchLocation("destination");}}} placeholder="Search destination"/><button type="button" onClick={()=>searchLocation("destination")}>Find</button></div></div>
      </div>
      <div className="map-instructions"><span><b>Map selection:</b> {locationMode === "pickup" ? "click the map to set pickup" : "click the map to set destination"}</span><div className="map-mode-toggle"><button type="button" className={locationMode==="pickup"?"selected":""} onClick={()=>setLocationMode("pickup")}>Set pickup</button><button type="button" className={locationMode==="destination"?"selected":""} onClick={()=>setLocationMode("destination")}>Set destination</button></div></div>
      <div className="onecar-map"><MapContainer center={MUMBAI} zoom={12} scrollWheelZoom={true}>
        <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        <MapEvents onPoint={handleMapPoint}/>
        {pickup?.point && <Marker position={pickup.point} icon={pickupIcon}/>}
        {destination?.point && <Marker position={destination.point} icon={destinationIcon}/>}
        {route?.coordinates?.length > 1 && <Polyline positions={route.coordinates} pathOptions={{ color: "#789653", weight: 5, opacity: 0.9 }}/>}
        <FitRoute route={route}/>
      </MapContainer></div>
      {locationError && <p className="map-error" role="alert">{locationError}</p>}
      <div className="map-route-summary"><div><span className="route-dot pickup-dot"/> <div><small>Pickup</small><strong>{pickup.label}</strong></div></div><div><span className="route-dot destination-dot"/><div><small>Destination</small><strong>{destination.label}</strong></div></div>
        <div className="route-metric"><small>Road distance</small><strong>{route ? `${route.km.toFixed(1)} km` : routeBusy ? "Calculating…" : "—"}</strong></div><div className="route-metric"><small>Estimated time</small><strong>{route ? `${route.minutes} min` : "—"}</strong></div></div>
      {routeError && <p className="map-error" role="alert">{routeError} Check the selected points or try again.</p>}
      <div className="map-booking-bottom">
        <div className="map-booking-fields">
          <div className="field"><label htmlFor="ride-when">When</label><select id="ride-when" value={rideNow ? "now" : "later"} onChange={e=>setRideNow(e.target.value === "now")}><option value="now">Ride now</option><option value="later">Schedule for later</option></select></div>
          {!rideNow && <><div className="field"><label htmlFor="ride-date">Pickup date</label><input id="ride-date" type="date" min={todayLocal()} value={date} onChange={e=>setDate(e.target.value)} required/></div>
          <div className="field"><label htmlFor="ride-time">Pickup time</label><input id="ride-time" type="time" value={time} onChange={e=>setTime(e.target.value)} required/></div></>}
          <div className="field"><label htmlFor="vehicle-category">Vehicle category</label><select id="vehicle-category" value={vehicle} onChange={e=>setVehicle(e.target.value)}>{Object.keys(VEHICLES).map(v=><option key={v} value={v}>{v}{driversOnline[v] ? ` · ${driversOnline[v]} online` : ""}</option>)}</select></div>
        </div>
        <div className="map-fare-card"><div><small>Estimated fare</small><strong>{fare === null ? "—" : money(fare)}</strong><span>{route ? `${route.km.toFixed(1)} km × vehicle rate` : "Select a valid route"}</span></div><button className="btn lime submit" type="submit" disabled={routeBusy || !route || !fare}>Continue booking →</button></div>
      </div>
      <div className="map-customer-fields"><div className="field"><label htmlFor="customer-name">Your name</label><input id="customer-name" autoComplete="name" value={customer.name} onChange={e=>setCustomer({...customer,name:e.target.value})} placeholder="Full name" required/></div><div className="field"><label htmlFor="customer-phone">Phone number</label><input id="customer-phone" autoComplete="tel" value={customer.phone} onChange={e=>setCustomer({...customer,phone:e.target.value})} placeholder="98XXXXXXXX" inputMode="tel" required/></div><div className="field"><label htmlFor="customer-email">Email (optional)</label><input id="customer-email" type="email" autoComplete="email" value={customer.email} onChange={e=>setCustomer({...customer,email:e.target.value})} placeholder="you@example.com"/></div><div className="field"><label htmlFor="payment-method">Payment method</label><select id="payment-method" value={paymentMethod} onChange={e=>setPaymentMethod(e.target.value)}><option value="cash">Cash to driver</option>{onlinePayments && <option value="online">Pay online (UPI / card)</option>}</select></div></div>
      <div className="note"><span>◈ <b>Map-based fare estimate</b> · Calculated from road distance</span><span>A nearby driver accepts your ride, then you get a PIN and live tracking.</span></div>
      {message && <div className="map-message" role="alert">{message}</div>}
    </form>
  </div>
  {showConfirm && <div className="map-modal-backdrop" role="presentation"><div className="map-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="confirm-title"><div className="modal-head"><h3 id="confirm-title">Confirm booking</h3><button className="close" type="button" onClick={()=>setShowConfirm(false)} aria-label="Close">×</button></div><p>{pickup.label} → {destination.label}</p><div className="estimate"><div><small>Road distance</small><strong>{route?.km.toFixed(1)} km</strong></div><div style={{textAlign:"right"}}><small>Estimated fare</small><strong>{money(fare)}</strong></div></div><p>Payment: {paymentMethod === "cash" ? "Cash to driver" : "Online (UPI / card)"}. Pickup: {rideNow ? "now" : `${date} at ${time}`}.</p><button className="btn dark" type="button" disabled={busy} onClick={confirmBooking}>{busy ? "Saving booking…" : "Confirm booking"}</button></div></div>}
  </section>;
}
