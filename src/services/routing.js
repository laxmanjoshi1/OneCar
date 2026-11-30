// Shared map helpers: road routing (public OSRM servers) and straight-line distance.
export const haversineKm = (lat1, lng1, lat2, lng2) => {
  const r = Math.PI / 180, dLat = (lat2 - lat1) * r, dLng = (lng2 - lng1) * r;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
};
export const bearing = ([lat1, lng1], [lat2, lng2]) => {
  const r = Math.PI / 180, y = Math.sin((lng2 - lng1) * r) * Math.cos(lat2 * r);
  const x = Math.cos(lat1 * r) * Math.sin(lat2 * r) - Math.sin(lat1 * r) * Math.cos(lat2 * r) * Math.cos((lng2 - lng1) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
};

export async function getRoute(from, to) {
  // Two public OSRM-compatible servers: if one is busy or rate-limited, try the other.
  const pair = `${from[1]},${from[0]};${to[1]},${to[0]}`;
  const endpoints = [
    `https://router.project-osrm.org/route/v1/driving/${pair}?overview=full&geometries=geojson`,
    `https://routing.openstreetmap.de/routed-car/route/v1/driving/${pair}?overview=full&geometries=geojson`,
  ];
  for (const url of endpoints) {
    try {
      const response = await fetch(url);
      if (!response.ok) continue;
      const result = await response.json();
      if (result.code !== "Ok" || !result.routes?.length) continue;
      const r = result.routes[0];
      return { km: r.distance / 1000, minutes: Math.max(1, Math.ceil(r.duration / 60)), coordinates: r.geometry.coordinates.map(([lon, lat]) => [lat, lon]) };
    } catch { /* try the next server */ }
  }
  throw new Error("Could not fetch a road route. Check your internet connection and try again. If it keeps happening, the public routing services may be temporarily unavailable or blocked on your network.");
}
