import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { api } from "../services/api";

const CATEGORIES = ["Comfort Sedan", "Premium SUV", "Executive Class"];
const FUELS = ["Petrol", "Diesel", "CNG", "Electric", "Hybrid"];
const blank = { full_name: "", phone: "", password: "", license_number: "", city: "", vehicle_name: "", vehicle_category: "Comfort Sedan", registration_number: "", fuel_type: "Petrol", seats: 4 };

export default function DriverAuth() {
  const isRegister = useLocation().pathname === "/driver/register";
  const navigate = useNavigate();
  const [form, setForm] = useState(blank);
  const [error, setError] = useState(""), [done, setDone] = useState(""), [busy, setBusy] = useState(false);
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  async function submit(e) {
    e.preventDefault(); setError(""); setBusy(true);
    try {
      if (isRegister) { const r = await api("/driver/register", { method: "POST", body: JSON.stringify({ ...form, seats: Number(form.seats) }) }); setDone(r.data.message); }
      else { await api("/driver/login", { method: "POST", body: JSON.stringify({ phone: form.phone, password: form.password }) }); navigate("/driver", { replace: true }); }
    } catch (err) { setError(err.message || "Something went wrong. Check your connection."); }
    finally { setBusy(false); }
  }

  if (done) return <main className="admin-auth-page"><div className="admin-auth-card">
    <Link className="admin-brand" to="/">↗ onecar<span>.</span></Link>
    <p className="admin-eyebrow">REGISTRATION SENT</p><h1>Thank you!</h1>
    <div className="admin-success" role="status">{done}</div>
    <p className="admin-muted">We review every driver's licence and vehicle details. Come back to the sign-in page after approval.</p>
    <Link className="admin-primary" style={{ textAlign: "center", textDecoration: "none" }} to="/driver/login">Go to driver sign in</Link>
  </div></main>;

  return <main className="admin-auth-page"><form className="admin-auth-card" onSubmit={submit}>
    <Link className="admin-brand" to="/">↗ onecar<span>.</span></Link>
    <p className="admin-eyebrow">DRIVER PORTAL</p><h1>{isRegister ? "Drive with OneCar." : "Welcome back, driver."}</h1>
    <p className="admin-muted">{isRegister ? "Register once. After an administrator approves you, you can sign in and start accepting rides." : "Sign in with your registered mobile number."}</p>
    {error && <div className="admin-error" role="alert">{error}</div>}
    {isRegister && <><label>Full name<input value={form.full_name} onChange={e => set("full_name", e.target.value)} autoComplete="name" minLength={2} maxLength={120} required /></label></>}
    <label>Mobile number<input value={form.phone} onChange={e => set("phone", e.target.value)} type="tel" inputMode="tel" autoComplete="tel" placeholder="98XXXXXXXX" required /></label>
    <label>Password<input value={form.password} onChange={e => set("password", e.target.value)} type="password" autoComplete={isRegister ? "new-password" : "current-password"} minLength={isRegister ? 8 : 1} required /></label>
    {isRegister && <>
      <label>Driving licence number<input value={form.license_number} onChange={e => set("license_number", e.target.value.toUpperCase())} maxLength={24} placeholder="MH0220200001234" required /></label>
      <label>City<input value={form.city} onChange={e => set("city", e.target.value)} maxLength={80} placeholder="Mumbai" /></label>
      <label>Vehicle name<input value={form.vehicle_name} onChange={e => set("vehicle_name", e.target.value)} maxLength={80} placeholder="Maruti Suzuki Dzire" required /></label>
      <label>Vehicle category<select value={form.vehicle_category} onChange={e => set("vehicle_category", e.target.value)}>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select></label>
      <label>Registration number<input value={form.registration_number} onChange={e => set("registration_number", e.target.value.toUpperCase())} maxLength={14} placeholder="MH02AB1234" required /></label>
      <label>Fuel<select value={form.fuel_type} onChange={e => set("fuel_type", e.target.value)}>{FUELS.map(f => <option key={f}>{f}</option>)}</select></label>
      <label>Passenger seats<input type="number" min="1" max="8" value={form.seats} onChange={e => set("seats", e.target.value)} required /></label>
    </>}
    <button className="admin-primary" disabled={busy}>{busy ? "Please wait…" : isRegister ? "Submit registration →" : "Sign in →"}</button>
    <Link className="admin-back-link" to={isRegister ? "/driver/login" : "/driver/register"}>{isRegister ? "Already approved? Sign in" : "New driver? Register here"}</Link>
    <Link className="admin-back-link" to="/">← Return to OneCar website</Link>
  </form></main>;
}
