import { useCallback, useEffect, useState } from "react";
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { api } from "../services/api";

const sections = [["Overview", "/admin"], ["Rides", "/admin/bookings"], ["Drivers", "/admin/drivers"], ["Earnings", "/admin/commission"], ["Customers", "/admin/customers"]];
const inr = n => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const when = iso => iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true }) : "—";
const ago = iso => { if (!iso) return "never"; const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`; };
const PAY_LABEL = { pending_cash: "Cash on ride", pending: "Awaiting payment", paid: "Paid", failed: "Failed", refund_due: "Refund due" };
const STATUS_LABEL = { awaiting_payment: "Awaiting payment", searching: "Finding driver", accepted: "Accepted", arrived: "Driver arrived", ongoing: "On trip", completed: "Completed", cancelled: "Cancelled", expired: "Expired" };
const Flash = ({ m }) => m ? <div className={m.ok ? "admin-success" : "admin-error"} role="status">{m.text}</div> : null;
const Heading = ({ eyebrow, title, children }) => <div className="admin-page-heading"><div><p className="admin-eyebrow">{eyebrow}</p><h1>{title}</h1>{children && <p className="admin-muted">{children}</p>}</div></div>;

function RidesTable({ rows, onCancel, empty = "No rides here yet." }) {
  if (!rows.length) return <p className="admin-empty">{empty}</p>;
  return <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Reference</th><th>Customer</th><th>Journey</th><th>Pickup (IST)</th><th>Fare</th><th>Payment</th><th>Status</th><th>Driver</th>{onCancel && <th>Action</th>}</tr></thead><tbody>
    {rows.map(r => <tr key={r.id}>
      <td><b>{r.booking_reference}</b><br /><small>{r.vehicle_category}</small></td>
      <td>{r.customer_name}<br /><small>{r.customer_phone}</small></td>
      <td style={{ whiteSpace: "normal", minWidth: 220 }}>{r.pickup_location} → {r.destination}<br /><small>{Number(r.distance_km).toFixed(1)} km · {r.duration_minutes} min</small></td>
      <td>{r.ride_now ? "Ride now" : ""}{r.ride_now && <br />}<small>{when(r.pickup_at)}</small></td>
      <td>{inr(r.total_fare)}</td>
      <td><span className={`admin-status ${r.payment_status === "paid" ? "completed" : r.payment_status === "refund_due" || r.payment_status === "failed" ? "cancelled" : "pending"}`}>{PAY_LABEL[r.payment_status] || r.payment_status}</span></td>
      <td><span className={`admin-status ${r.status}`}>{STATUS_LABEL[r.status] || r.status}</span>{r.status_reason && <><br /><small title={r.status_reason}>{r.status_reason.slice(0, 40)}</small></>}</td>
      <td>{r.driver_name ? <>{r.driver_name}<br /><small>{r.vehicle_name} · {r.vehicle_registration}</small></> : "—"}</td>
      {onCancel && <td>{["awaiting_payment", "searching", "accepted", "arrived", "ongoing"].includes(r.status) && <button className="admin-reject" onClick={() => onCancel(r)}>Cancel</button>}</td>}
    </tr>)}
  </tbody></table></div>;
}
function useCancel(refresh, setMessage) {
  return async row => {
    const reason = window.prompt(`Reason for cancelling ${row.booking_reference} (shown to the customer):`);
    if (reason === null) return;
    try { await api(`/admin/bookings/${row.id}/cancel`, { method: "POST", body: JSON.stringify({ reason }) }); setMessage({ ok: true, text: `Ride ${row.booking_reference} cancelled.` }); await refresh(); }
    catch (e) { setMessage({ ok: false, text: e.message }); }
  };
}

function Overview({ stats, bookings, refresh }) {
  const [message, setMessage] = useState(null);
  const cancel = useCancel(refresh, setMessage);
  const cards = [
    ["Drivers awaiting approval", stats.pending_drivers ?? "—"], ["Drivers online now", stats.online_drivers ?? "—"], ["Finding a driver", stats.searching_rides ?? "—"], ["Rides in progress", stats.active_rides ?? "—"],
    ["Completed rides", stats.completed_rides ?? "—"], ["Revenue (completed)", inr(stats.completed_revenue)], ["Commission earned", inr(stats.commission_earned)], ["Rides today", stats.rides_today ?? "—"]
  ];
  return <section><Heading eyebrow="OVERVIEW" title="Dashboard">Live snapshot of OneCar. Commission rate: {stats.commission_percent ?? "—"}%. Drivers accept rides themselves; you approve the drivers.</Heading>
    <div className="admin-stat-grid">{cards.map(([label, value]) => <article className="admin-stat" key={label}><span>{label}</span><strong>{value}</strong></article>)}</div>
    {stats.pending_drivers > 0 && <div className="admin-panel"><div className="admin-panel-heading"><h2>{stats.pending_drivers} driver registration(s) waiting for you</h2><Link to="/admin/drivers">Review →</Link></div></div>}
    <Flash m={message} />
    <div className="admin-panel"><div className="admin-panel-heading"><h2>Latest rides</h2><Link to="/admin/bookings">All rides →</Link></div><RidesTable rows={bookings.slice(0, 8)} onCancel={cancel} /></div></section>;
}

function Rides({ bookings, refresh }) {
  const [query, setQuery] = useState(""), [tab, setTab] = useState("all"), [message, setMessage] = useState(null);
  const cancel = useCancel(refresh, setMessage);
  const groups = { all: null, live: ["searching", "accepted", "arrived", "ongoing"], completed: ["completed"], closed: ["cancelled", "expired", "awaiting_payment"] };
  const inTab = b => !groups[tab] || groups[tab].includes(b.status);
  const filtered = bookings.filter(b => inTab(b) && JSON.stringify(b).toLowerCase().includes(query.toLowerCase()));
  return <section><Heading eyebrow="RIDES" title="Rides">Drivers accept rides themselves, so there is nothing to approve here. You can watch every ride and cancel one in an emergency.</Heading>
    <Flash m={message} />
    <div className="admin-panel">
      <div className="admin-row-actions" style={{ marginBottom: 14 }}>{[["all", "All"], ["live", "Live"], ["completed", "Completed"], ["closed", "Cancelled / expired"]].map(([k, l]) => <button key={k} className={tab === k ? "admin-primary" : "admin-secondary"} onClick={() => setTab(k)}>{l} ({bookings.filter(b => !groups[k] || groups[k].includes(b.status)).length})</button>)}</div>
      <input className="admin-search" placeholder="Search reference, customer, driver, phone or route…" value={query} onChange={e => setQuery(e.target.value)} />
      <RidesTable rows={filtered} onCancel={cancel} /></div></section>;
}

const DRIVER_TABS = [["pending", "Awaiting approval"], ["approved", "Approved"], ["suspended", "Suspended"], ["rejected", "Rejected"], ["all", "All"]];
function Drivers({ refreshStats }) {
  const [drivers, setDrivers] = useState([]), [tab, setTab] = useState("pending"), [message, setMessage] = useState(null), [loaded, setLoaded] = useState(false);
  const load = useCallback(() => api("/admin/drivers").then(r => { setDrivers(r.data || []); setLoaded(true); }).catch(e => setMessage({ ok: false, text: e.message })), []);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [load]);
  async function setStatus(d, status) {
    let reason = "";
    if (status !== "approved") { reason = window.prompt(status === "rejected" ? `Reason for rejecting ${d.full_name} (the driver will see it):` : `Reason for suspending ${d.full_name} (the driver will see it):`); if (reason === null) return; }
    else if (!window.confirm(`Approve ${d.full_name}? They will be able to sign in and accept rides.`)) return;
    setMessage(null);
    try { await api(`/admin/drivers/${d.id}/status`, { method: "POST", body: JSON.stringify({ status, reason }) }); setMessage({ ok: true, text: `${d.full_name}: ${status}.` }); await load(); refreshStats(); }
    catch (e) { setMessage({ ok: false, text: e.message }); }
  }
  async function remove(d) {
    if (!window.confirm(`Delete driver ${d.full_name} (${d.phone})? This cannot be undone.`)) return;
    setMessage(null);
    try { await api(`/admin/drivers/${d.id}`, { method: "DELETE" }); setMessage({ ok: true, text: "Driver deleted." }); await load(); refreshStats(); }
    catch (e) { setMessage({ ok: false, text: e.message }); }
  }
  const list = drivers.filter(d => tab === "all" || d.status === tab);
  return <section><Heading eyebrow="DRIVER MANAGEMENT" title="Drivers">Drivers register themselves at <b>/driver/register</b>. Approve a driver once you have checked their licence and vehicle — only then can they sign in for the first time.</Heading>
    <Flash m={message} />
    <div className="admin-panel">
      <div className="admin-row-actions" style={{ marginBottom: 14 }}>{DRIVER_TABS.map(([k, l]) => <button key={k} className={tab === k ? "admin-primary" : "admin-secondary"} onClick={() => setTab(k)}>{l} ({drivers.filter(d => k === "all" || d.status === k).length})</button>)}</div>
      {list.length ? <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Driver</th><th>Licence</th><th>Vehicle</th><th>Status</th><th>Live</th><th>Rides</th><th>Registered</th><th>Actions</th></tr></thead><tbody>
        {list.map(d => <tr key={d.id}>
          <td><b>{d.full_name}</b><br /><small>{d.phone}{d.city ? ` · ${d.city}` : ""}</small></td>
          <td>{d.license_number || "—"}</td>
          <td>{d.vehicle?.name || "—"}<br /><small>{d.vehicle?.category} · {d.vehicle?.registration_number || "—"}</small></td>
          <td><span className={`admin-status ${d.status}`}>{d.status}</span>{d.status_reason && <><br /><small title={d.status_reason}>{d.status_reason.slice(0, 36)}</small></>}</td>
          <td>{d.status === "approved" ? (d.live ? <span className="admin-status confirmed">● Online</span> : <small>Offline · seen {ago(d.location_at)}</small>) : "—"}</td>
          <td>{d.rides}<br /><small>{inr(d.earned)}</small></td>
          <td>{when(d.created_at)}</td>
          <td><div className="admin-row-actions">
            {d.status !== "approved" && <button className="admin-accept" onClick={() => setStatus(d, "approved")}>{d.status === "suspended" ? "Reactivate" : "Approve"}</button>}
            {(d.status === "pending") && <button className="admin-reject" onClick={() => setStatus(d, "rejected")}>Reject</button>}
            {d.status === "approved" && <button className="admin-secondary" onClick={() => setStatus(d, "suspended")}>Suspend</button>}
            <button className="admin-reject" onClick={() => remove(d)}>Delete</button></div></td></tr>)}
      </tbody></table></div> : <p className="admin-empty">{loaded ? "No drivers in this list." : "Loading…"}</p>}</div></section>;
}

const CATEGORIES = ["Comfort Sedan", "Premium SUV", "Executive Class"];
function Commission({ refreshStats }) {
  const [range, setRange] = useState("30d"), [data, setData] = useState(null), [error, setError] = useState(""), [message, setMessage] = useState(null), [percent, setPercent] = useState(""), [rates, setRates] = useState(null);
  const load = useCallback(() => api(`/admin/commission?range=${range}`).then(r => { setData(r.data); setPercent(p => p === "" ? r.data.commission_percent : p); setRates(x => x || r.data.rates); setError(""); }).catch(e => setError(e.message)), [range]);
  useEffect(() => { load(); }, [load]);
  async function save(e) {
    e.preventDefault(); setMessage(null);
    try { const r = await api("/admin/settings", { method: "PATCH", body: JSON.stringify({ commission_percent: Number(percent), rates }) }); setMessage({ ok: true, text: r.data.message }); await load(); await refreshStats(); }
    catch (err) { setMessage({ ok: false, text: err.message }); }
  }
  const setRate = (c, k, v) => setRates(r => ({ ...r, [c]: { ...r[c], [k]: v === "" ? "" : Number(v) } }));
  const e = data?.earned, x = data?.expected;
  return <section><Heading eyebrow="EARNINGS" title="Earnings & prices">Your platform commission on each ride. “Expected” becomes “earned” when the driver completes the ride.</Heading>
    {error && <div className="admin-error">{error}</div>}<Flash m={message} />
    {rates && <div className="admin-panel"><h2>Commission & ride prices</h2><form onSubmit={save}>
      <div className="admin-form-actions" style={{ marginBottom: 14 }}><label className="admin-inline-check" style={{ fontSize: 12, fontWeight: 700 }}>Commission on each fare <input style={{ width: 90, padding: 10, border: "1px solid #e0e6dc", borderRadius: 10 }} type="number" min="0" max="50" step="0.5" value={percent} onChange={ev => setPercent(ev.target.value)} required /> %</label></div>
      <div className="admin-vehicle-form">{CATEGORIES.map(c => <div key={c} style={{ display: "contents" }}>
        <label>{c} — base fare (₹)<input type="number" min="0" step="1" value={rates[c].base_fare} onChange={ev => setRate(c, "base_fare", ev.target.value)} required /></label>
        <label>{c} — per km (₹)<input type="number" min="0" step="0.5" value={rates[c].per_km} onChange={ev => setRate(c, "per_km", ev.target.value)} required /></label></div>)}</div>
      <div className="admin-form-actions" style={{ marginTop: 14 }}><button className="admin-primary">Save</button><small className="admin-muted">Applies to rides booked or accepted from now on; accepted rides keep the rate they were accepted at.</small></div></form></div>}
    <div className="admin-panel"><div className="admin-form-actions"><label style={{ fontSize: 12, fontWeight: 700 }}>Period <select value={range} onChange={ev => setRange(ev.target.value)}><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option><option value="month">This month</option><option value="90d">Last 90 days</option><option value="all">All time</option></select></label></div></div>
    {data && <><div className="admin-stat-grid">
      <article className="admin-stat"><span>Commission earned</span><strong>{inr(e.commission)}</strong></article>
      <article className="admin-stat"><span>Commission expected</span><strong>{inr(x.commission)}</strong></article>
      <article className="admin-stat"><span>Completed rides</span><strong>{e.rides}</strong></article>
      <article className="admin-stat"><span>Driver share</span><strong>{inr(e.driver_payout)}</strong></article></div>
      <div className="admin-panel"><h2>Earned by category</h2>{data.by_category.length ? <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Category</th><th>Rides</th><th>Gross fares</th><th>Commission</th></tr></thead><tbody>{data.by_category.map(c => <tr key={c.category}><td>{c.category}</td><td>{c.rides}</td><td>{inr(c.gross)}</td><td>{inr(c.commission)}</td></tr>)}</tbody></table></div> : <p className="admin-empty">No completed rides in this period.</p>}</div>
      <div className="admin-panel"><h2>Ride-by-ride</h2>{data.rows.length ? <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Ride</th><th>Pickup (IST)</th><th>Driver</th><th>Fare</th><th>Rate</th><th>Commission</th><th>Driver share</th><th>Status</th></tr></thead><tbody>
        {data.rows.map(r => <tr key={r.id}><td>{r.booking_reference}<br /><small>{r.customer_name}</small></td><td>{when(r.pickup_at)}</td><td>{r.driver_name || "—"}<br /><small>{r.vehicle_registration || ""}</small></td><td>{inr(r.total_fare)}</td><td>{r.commission_rate}%</td><td><b>{inr(r.commission_amount)}</b></td><td>{inr(r.driver_earning)}</td><td><span className={`admin-status ${r.commission_status === "earned" ? "completed" : "pending"}`}>{r.commission_status === "earned" ? "Earned" : "Expected"}</span></td></tr>)}
      </tbody></table></div> : <p className="admin-empty">Nothing yet — commission appears once a driver accepts a ride.</p>}</div></>}</section>;
}

function Customers() {
  const [rows, setRows] = useState([]), [error, setError] = useState("");
  useEffect(() => { api("/admin/customers").then(r => setRows(r.data || [])).catch(e => setError(e.message)); }, []);
  return <section><Heading eyebrow="CUSTOMER DIRECTORY" title="Customers">Everyone who has booked or registered.</Heading>{error && <div className="admin-error">{error}</div>}
    <div className="admin-panel">{rows.length ? <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Name</th><th>Phone</th><th>Email</th><th>Account</th><th>Rides</th><th>Spent (completed)</th><th>Joined</th></tr></thead><tbody>{rows.map(r => <tr key={r.id}><td>{r.full_name}</td><td>{r.phone}</td><td>{r.email || "—"}</td><td>{r.has_account ? "Registered" : "Guest"}</td><td>{r.bookings}</td><td>{inr(r.completed_spend)}</td><td>{when(r.created_at)}</td></tr>)}</tbody></table></div> : <p className="admin-empty">No customers yet.</p>}</div></section>;
}

export default function AdminDashboard() {
  const [authorized, setAuthorized] = useState(null), [stats, setStats] = useState({}), [bookings, setBookings] = useState([]), [error, setError] = useState("");
  const navigate = useNavigate(), location = useLocation();
  const refresh = useCallback(async () => {
    const [s, b] = await Promise.all([api("/admin/dashboard"), api("/admin/bookings")]);
    setStats(s.data || {}); setBookings(b.data || []); setError("");
  }, []);
  const refreshSafe = useCallback(() => refresh().catch(e => setError(e.message)), [refresh]);
  useEffect(() => {
    let alive = true, timer;
    api("/admin/me").then(() => { if (!alive) return; setAuthorized(true); refreshSafe(); timer = setInterval(refreshSafe, 15000); }).catch(() => { if (alive) setAuthorized(false); });
    return () => { alive = false; clearInterval(timer); };
  }, [refreshSafe]);
  async function logout() { try { await api("/admin/logout", { method: "POST", body: JSON.stringify({}) }); } catch { /* already signed out */ } navigate("/admin/login", { replace: true }); }
  if (authorized === null) return <div className="admin-loading">Checking administrator access…</div>;
  if (!authorized) return <Navigate to="/admin/login" replace state={{ from: location.pathname }} />;
  return <div className="admin-layout"><aside className="admin-sidebar"><Link className="admin-brand" to="/">↗ onecar<span>.</span></Link><p className="admin-sidebar-label">WORKSPACE</p>
    <nav>{sections.map(([name, path]) => <Link key={path} className={location.pathname === path ? "selected" : ""} to={path}>{name}{path === "/admin/drivers" && stats.pending_drivers > 0 ? ` (${stats.pending_drivers})` : ""}</Link>)}</nav>
    <div className="admin-sidebar-bottom"><span>Administrator</span><button onClick={logout}>Sign out</button><Link to="/">← View website</Link></div></aside>
    <main className="admin-main"><header className="admin-topbar"><span>OneCar / Admin</span><span>{stats.pending_drivers > 0 ? `${stats.pending_drivers} driver(s) awaiting approval` : "All caught up"}</span></header>
      {error && <div className="admin-error">{error}</div>}
      <Routes><Route index element={<Overview stats={stats} bookings={bookings} refresh={refreshSafe} />} />
        <Route path="bookings" element={<Rides bookings={bookings} refresh={refreshSafe} />} />
        <Route path="drivers" element={<Drivers refreshStats={refreshSafe} />} />
        <Route path="commission" element={<Commission refreshStats={refreshSafe} />} />
        <Route path="customers" element={<Customers />} />
        <Route path="*" element={<Navigate to="/admin" replace />} /></Routes></main></div>;
}
