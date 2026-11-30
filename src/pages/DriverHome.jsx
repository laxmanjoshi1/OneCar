import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { api } from "../services/api";
import LiveMap from "../components/LiveMap";

const inr = n => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const when = iso => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: true });
const navUrl = (lat, lng) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;
const GPS_TEXT = { idle: "GPS off", waiting: "Getting GPS signal…", ok: "GPS on", denied: "Location blocked — allow it in your browser settings", error: "GPS unavailable on this device" };

/**
 * Streams the phone's GPS to the server: every 4 s during a ride, every 10 s while waiting for requests.
 * A screen wake-lock keeps the screen on, because browsers stop GPS when the screen is off or the tab is hidden.
 */
function useGps(enabled, intervalMs) {
  const [pos, setPos] = useState(null), [gps, setGps] = useState("idle");
  useEffect(() => {
    if (!enabled) { setGps("idle"); return; }
    if (!navigator.geolocation) { setGps("error"); return; }
    setGps("waiting");
    let latest = null, lock = null;
    const watch = navigator.geolocation.watchPosition(p => {
      const c = p.coords;
      latest = { lat: c.latitude, lng: c.longitude, heading: Number.isFinite(c.heading) ? c.heading : null, accuracy: c.accuracy, t: Date.now() };
      setPos(latest); setGps("ok");
    }, e => setGps(e.code === 1 ? "denied" : "error"), { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
    const send = () => { if (latest && Date.now() - latest.t < 90000) api("/driver/location", { method: "POST", body: JSON.stringify(latest) }).catch(() => {}); };
    const timer = setInterval(send, intervalMs), first = setTimeout(send, 1200);
    const getLock = async () => { try { lock = await navigator.wakeLock?.request("screen"); } catch { /* not supported */ } };
    getLock();
    const onVisible = () => { if (!document.hidden) { getLock(); send(); } };
    document.addEventListener("visibilitychange", onVisible);
    return () => { navigator.geolocation.clearWatch(watch); clearInterval(timer); clearTimeout(first); document.removeEventListener("visibilitychange", onVisible); lock?.release?.().catch(() => {}); };
  }, [enabled, intervalMs]);
  return { pos, gps };
}

function ActiveRide({ ride, pos, act }) {
  const [pin, setPin] = useState(""), [eta, setEta] = useState(null);
  const ongoing = ride.status === "ongoing";
  const goal = ongoing ? [ride.destination_lat, ride.destination_lng] : [ride.pickup_lat, ride.pickup_lng];
  const onRoute = useCallback(r => setEta(r), []);
  const STAGE = { accepted: "Head to the pickup", arrived: "Waiting for the customer", ongoing: "Ride in progress" };
  return <section className="drv-card drv-active">
    <div className="drv-stage"><span>{STAGE[ride.status]}</span>{eta && <b>{eta.minutes} min · {eta.km.toFixed(1)} km</b>}</div>
    <LiveMap height={260} pickup={[ride.pickup_lat, ride.pickup_lng]} destination={[ride.destination_lat, ride.destination_lng]} driver={pos ? { lat: pos.lat, lng: pos.lng, heading: pos.heading } : null} target={ongoing ? "destination" : "pickup"} onRoute={onRoute} />
    <div className="drv-route"><div><small>Pickup</small><strong>{ride.pickup_location}</strong></div><div><small>Drop-off</small><strong>{ride.destination}</strong></div></div>
    <div className="drv-meta"><span>{ride.customer_name}</span><a href={`tel:${ride.customer_phone}`}>📞 Call</a><span>{ride.distance_km.toFixed(1)} km</span><span>{inr(ride.total_fare)}</span></div>
    {ride.payment_method === "cash" && ride.payment_status !== "paid" && <div className="drv-cash">Collect {inr(ride.total_fare)} in cash at the end of the ride</div>}
    {ride.payment_method === "online" && <div className="drv-cash paid">Paid online — nothing to collect</div>}
    <a className="drv-btn ghost" target="_blank" rel="noreferrer" href={navUrl(goal[0], goal[1])}>🧭 Navigate to {ongoing ? "drop-off" : "pickup"}</a>
    {ride.status === "accepted" && <button className="drv-btn" onClick={() => act(`rides/${ride.id}/arrived`)}>I've arrived at pickup</button>}
    {!ongoing && <form className="drv-pin" onSubmit={e => { e.preventDefault(); act(`rides/${ride.id}/start`, { pin }).then(() => setPin("")); }}>
      <input value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))} inputMode="numeric" placeholder="Customer PIN" aria-label="Customer ride PIN" autoComplete="off" />
      <button className="drv-btn" disabled={pin.length !== 4}>Start ride</button>
    </form>}
    {ongoing && <button className="drv-btn" onClick={() => window.confirm(ride.payment_method === "cash" ? `Complete the ride? Make sure you collected ${inr(ride.total_fare)}.` : "Complete the ride?") && act(`rides/${ride.id}/complete`)}>Complete ride</button>}
    {!ongoing && <button className="drv-btn danger" onClick={() => window.confirm("Drop this ride? It goes back to other drivers.") && act(`rides/${ride.id}/cancel`)}>Drop this ride</button>}
    <small className="drv-hint">You earn {inr(ride.your_earning)} for this ride.</small>
  </section>;
}

function Earnings() {
  const [d, setD] = useState(null), [err, setErr] = useState("");
  useEffect(() => { api("/driver/earnings").then(r => setD(r.data)).catch(e => setErr(e.message)); }, []);
  if (err) return <div className="admin-error">{err}</div>;
  if (!d) return <p className="drv-hint">Loading…</p>;
  return <>
    <div className="drv-stats">{[["Today", d.today], ["7 days", d.week], ["30 days", d.month]].map(([l, x]) => <div className="drv-card" key={l}><small>{l}</small><strong>{inr(x.earnings)}</strong><span>{x.rides} ride(s)</span></div>)}</div>
    <section className="drv-card"><h3>Recent rides</h3>{d.recent.length ? d.recent.map(r => <div className="drv-row" key={r.id}><div><b>{r.booking_reference}</b><small>{r.pickup_location} → {r.destination}</small><small>{when(r.completed_at)}</small></div><strong>{inr(r.driver_earning)}</strong></div>) : <p className="drv-hint">No completed rides yet.</p>}</section>
  </>;
}

export default function DriverHome() {
  const navigate = useNavigate();
  const [auth, setAuth] = useState("loading"), [state, setState] = useState(null), [msg, setMsg] = useState(null), [tab, setTab] = useState("rides");
  const audio = useRef(null), seen = useRef(new Set());

  const poll = useCallback(async () => {
    try { const r = await api("/driver/state"); setState(r.data); setAuth("ok"); }
    catch (e) { if (/sign in|not active/i.test(e.message)) setAuth("out"); }
  }, []);
  useEffect(() => {
    poll();
    const t = setInterval(() => { if (!document.hidden) poll(); }, 4000);
    const onVisible = () => { if (!document.hidden) poll(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onVisible); };
  }, [poll]);

  const driver = state?.driver, active = state?.active, online = Boolean(driver?.online);
  const { pos, gps } = useGps(online || Boolean(active), active ? 4000 : 10000);

  // Beep + vibrate when a new ride request appears.
  useEffect(() => {
    const ids = (state?.requests || []).map(r => r.id), fresh = ids.some(id => !seen.current.has(id));
    ids.forEach(id => seen.current.add(id));
    if (fresh) { try { const ctx = audio.current; if (ctx) { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 880; o.connect(g); g.connect(ctx.destination); g.gain.setValueAtTime(0.2, ctx.currentTime); o.start(); o.stop(ctx.currentTime + 0.35); } navigator.vibrate?.([200, 100, 200]); } catch { /* sound not available */ } }
  }, [state]);

  const act = useCallback(async (path, body) => {
    setMsg(null);
    try { await api(`/driver/${path}`, { method: "POST", body: JSON.stringify(body || {}) }); }
    catch (e) { setMsg(e.message); }
    await poll();
  }, [poll]);
  const toggleOnline = () => { if (!audio.current) { try { audio.current = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* ignore */ } } act("online", { online: !online }); };
  async function logout() { try { await api("/driver/logout", { method: "POST", body: JSON.stringify({}) }); } catch { /* already out */ } navigate("/driver/login", { replace: true }); }

  if (auth === "loading") return <div className="admin-loading">Loading driver portal…</div>;
  if (auth === "out") return <Navigate to="/driver/login" replace />;

  return <div className="drv-app">
    <header className="drv-head">
      <div><Link to="/" className="admin-brand">↗ onecar<span>.</span></Link><small>{driver.full_name} · {driver.vehicle?.registration_number}</small></div>
      <button className={`drv-switch ${online ? "on" : ""}`} onClick={toggleOnline} aria-pressed={online}>{online ? "Online" : "Offline"}<i /></button>
    </header>
    {(online || active) && <div className={`drv-gps ${gps}`}>{GPS_TEXT[gps]}{gps === "ok" && pos ? ` · ±${Math.round(pos.accuracy)} m` : ""}{gps === "ok" && <em> Keep this screen open so customers see your live location.</em>}</div>}
    {msg && <div className="admin-error" role="alert">{msg}</div>}
    <nav className="drv-tabs"><button className={tab === "rides" ? "on" : ""} onClick={() => setTab("rides")}>Rides</button><button className={tab === "earnings" ? "on" : ""} onClick={() => setTab("earnings")}>Earnings</button><button onClick={logout}>Sign out</button></nav>

    {tab === "earnings" ? <Earnings /> : <>
      {active && <ActiveRide key={active.id} ride={active} pos={pos} act={act} />}

      {!active && !online && <section className="drv-card drv-offline"><h3>You're offline</h3><p>Go online to start receiving ride requests near you.</p><button className="drv-btn" onClick={toggleOnline}>Go online</button></section>}

      {!active && online && <section>
        <h3 className="drv-title">Ride requests {state.requests.length > 0 && `(${state.requests.length})`}</h3>
        {!pos && <p className="drv-hint">Waiting for your GPS location before showing nearby rides…</p>}
        {pos && state.requests.length === 0 && <div className="drv-card drv-wait"><div className="drv-pulse" /><p>Looking for rides near you…</p></div>}
        {state.requests.map(r => <article className="drv-card drv-req" key={r.id}>
          <div className="drv-req-top"><b>{r.ride_now ? "Ride now" : when(r.pickup_at)}</b><span>{r.pickup_distance_km.toFixed(1)} km away</span></div>
          <div className="drv-route"><div><small>Pickup</small><strong>{r.pickup_location}</strong></div><div><small>Drop-off</small><strong>{r.destination}</strong></div></div>
          <div className="drv-meta"><span>{r.customer_name}</span><span>{r.distance_km.toFixed(1)} km · {r.duration_minutes} min</span><span>{r.payment_method === "cash" ? "Cash" : "Paid online"}</span></div>
          <div className="drv-earn">You earn <b>{inr(r.your_earning)}</b></div>
          <div className="drv-actions"><button className="drv-btn" onClick={() => act(`rides/${r.id}/accept`)}>Accept</button><button className="drv-btn ghost" onClick={() => act(`rides/${r.id}/decline`)}>Skip</button></div>
        </article>)}
      </section>}

      {state.upcoming.length > 0 && <section><h3 className="drv-title">Your upcoming rides</h3>{state.upcoming.map(r => <article className="drv-card" key={r.id}>
        <div className="drv-req-top"><b>{r.ride_now ? "Ride now" : when(r.pickup_at)}</b><span>{inr(r.your_earning)}</span></div>
        <div className="drv-route"><div><small>Pickup</small><strong>{r.pickup_location}</strong></div><div><small>Drop-off</small><strong>{r.destination}</strong></div></div>
        <div className="drv-meta"><span>{r.customer_name}</span><a href={`tel:${r.customer_phone}`}>📞 Call</a><span>{r.booking_reference}</span></div>
        <button className="drv-btn danger" onClick={() => window.confirm("Drop this ride? It goes back to other drivers.") && act(`rides/${r.id}/cancel`)}>Drop this ride</button>
      </article>)}</section>}
    </>}
  </div>;
}
