import { useEffect, useRef, useState } from "react";
import { MapContainer, TileLayer, Marker, Polyline, useMap, useMapEvents } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { bearing, getRoute, haversineKm } from "../services/routing";

const pin = (cls, label) => L.divIcon({ className: "onecar-map-marker-wrap", html: `<div class="onecar-map-marker ${cls}"><span>${label}</span></div>`, iconSize: [30, 38], iconAnchor: [15, 34] });
const PICKUP = pin("pickup", "P"), DROP = pin("destination", "D");
const carHtml = deg => `<div class="live-car" style="transform:rotate(${deg}deg)"><svg viewBox="0 0 24 24" width="32" height="32"><path d="M12 2l7 19-7-4-7 4z" fill="#14211d" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg></div>`;

// The driver's car: glides smoothly between GPS updates instead of jumping, and turns to face the direction of travel.
function CarMarker({ driver, followRef }) {
  const map = useMap();
  const s = useRef({ marker: null, pos: null, heading: 0, raf: 0 });
  useEffect(() => () => { cancelAnimationFrame(s.current.raf); s.current.marker?.remove(); s.current.marker = null; }, []);
  useEffect(() => {
    if (!driver) return;
    const st = s.current, to = [driver.lat, driver.lng];
    let heading = Number.isFinite(driver.heading) ? driver.heading : st.heading;
    if (st.pos && !Number.isFinite(driver.heading) && haversineKm(st.pos[0], st.pos[1], to[0], to[1]) > 0.004) heading = bearing(st.pos, to);
    st.heading = heading;
    if (!st.marker) {
      st.marker = L.marker(to, { icon: L.divIcon({ className: "onecar-map-marker-wrap", html: carHtml(heading), iconSize: [32, 32], iconAnchor: [16, 16] }), zIndexOffset: 1000, interactive: false }).addTo(map);
      st.pos = to; return;
    }
    const el = st.marker.getElement()?.firstChild; if (el) el.style.transform = `rotate(${heading}deg)`;
    const from = st.pos, start = performance.now(), jump = haversineKm(from[0], from[1], to[0], to[1]) > 2;   // a big jump (e.g. GPS recovered) is not animated
    cancelAnimationFrame(st.raf);
    const step = now => {
      const t = jump ? 1 : Math.min(1, (now - start) / 3800);
      const p = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
      st.marker.setLatLng(p); st.pos = p;
      if (t < 1) st.raf = requestAnimationFrame(step);
    };
    st.raf = requestAnimationFrame(step);
    if (followRef.current) map.panTo(to, { animate: true, duration: 1.2, easeLinearity: 0.5 });
  }, [driver?.lat, driver?.lng, driver?.heading, map, followRef]);
  return null;
}

function Controls({ followRef, setFollow }) {
  useMapEvents({ dragstart() { followRef.current = false; setFollow(false); } });
  return null;
}
function FitOnce({ points }) {
  const map = useMap(), done = useRef(false);
  useEffect(() => {
    const pts = points.filter(Boolean);
    if (done.current || pts.length < 2) return;
    done.current = true; map.fitBounds(pts, { padding: [40, 40], maxZoom: 16 });
  }, [points, map]);
  return null;
}

/**
 * Live ride map. `driver` = { lat, lng, heading } (null until the first GPS fix).
 * `target` is where the driver is heading: "pickup" before the ride starts, "destination" after.
 * `onRoute({ km, minutes, approx })` reports the road distance/ETA from the driver to the target.
 */
export default function LiveMap({ pickup, destination, driver, target = "pickup", onRoute, height = 320 }) {
  const followRef = useRef(true);
  const [follow, setFollow] = useState(true);
  const [route, setRoute] = useState(null);
  const last = useRef({ busy: false, t: 0, pos: null, target: null });
  const goal = target === "destination" ? destination : pickup;

  // Road route + ETA from the driver to the target: refreshed every 20 s, or sooner if the driver moved far / the target changed.
  useEffect(() => {
    if (!driver || !goal) return;
    const l = last.current, moved = l.pos ? haversineKm(l.pos[0], l.pos[1], driver.lat, driver.lng) * 1000 : Infinity;
    if (l.busy || (l.target === target && Date.now() - l.t < 20000 && moved < 300)) return;
    l.busy = true;
    getRoute([driver.lat, driver.lng], goal)
      .then(r => { setRoute(r); onRoute?.({ km: r.km, minutes: r.minutes, approx: false }); })
      .catch(() => {   // routing server busy: fall back to straight-line distance at ~25 km/h
        const km = haversineKm(driver.lat, driver.lng, goal[0], goal[1]) * 1.35;
        setRoute(null); onRoute?.({ km, minutes: Math.max(1, Math.round(km / 25 * 60)), approx: true });
      })
      .finally(() => { last.current = { busy: false, t: Date.now(), pos: [driver.lat, driver.lng], target }; });
  }, [driver?.lat, driver?.lng, goal, target, onRoute]);

  const fitPoints = [pickup, destination, driver ? [driver.lat, driver.lng] : null];
  return <div className="live-map-wrap" style={{ height }}>
    <MapContainer center={pickup || destination || [19.076, 72.8777]} zoom={14} scrollWheelZoom>
      <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
      {pickup && <Marker position={pickup} icon={PICKUP} />}
      {destination && <Marker position={destination} icon={DROP} />}
      {route?.coordinates?.length > 1 && <Polyline positions={route.coordinates} pathOptions={{ color: "#2f6fdb", weight: 5, opacity: 0.85 }} />}
      <CarMarker driver={driver} followRef={followRef} />
      <Controls followRef={followRef} setFollow={setFollow} />
      <FitOnce points={fitPoints} />
    </MapContainer>
    {driver && !follow && <button type="button" className="live-recenter" onClick={() => { followRef.current = true; setFollow(true); }}>◎ Follow car</button>}
  </div>;
}
