const PHARMACY_HUB = {
  lat: 5.56,
  lng: -0.2057,
  name: 'MEDIDROP Central Pharmacy',
};

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

/**
 * Compute great-circle distance in kilometers between two lat/lng points.
 */
function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Estimate delivery ETA in minutes from current position to destination.
 */
function estimateEtaMinutes(fromLat, fromLng, destLat, destLng) {
  const km = haversineKm(fromLat, fromLng, destLat, destLng);
  if (km < 0.08) return 0;
  // Average urban courier speed ~26 km/h plus 2 min handoff buffer
  return Math.max(1, Math.round((km / 26) * 60 + 2));
}

/**
 * Deterministic fallback coordinates around the pharmacy hub derived from an address string.
 */
function geocodeAddressFallback(address = '') {
  let hash = 2166136261;
  for (let i = 0; i < address.length; i += 1) {
    hash ^= address.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const angle = ((hash >>> 0) % 360) * (Math.PI / 180);
  const distanceDeg = 0.012 + (((hash >>> 8) % 24) / 1000); // ~1.3 km to ~4.0 km
  return {
    lat: Number((PHARMACY_HUB.lat + Math.sin(angle) * distanceDeg * 0.75).toFixed(5)),
    lng: Number((PHARMACY_HUB.lng + Math.cos(angle) * distanceDeg).toFixed(5)),
  };
}

module.exports = {
  PHARMACY_HUB,
  haversineKm,
  estimateEtaMinutes,
  geocodeAddressFallback,
};
