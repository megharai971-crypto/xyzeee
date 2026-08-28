const { haversineKm } = require('../utils/helpers');

function nearestNeighbor(points) {
  if (!points.length) return { order: [], distanceKm: 0 };
  const remaining = points.map((p, i) => ({ ...p, _i: i }));
  const path = [remaining.shift()];
  while (remaining.length) {
    const last = path[path.length - 1];
    let best = 0;
    let bestD = Infinity;
    remaining.forEach((p, idx) => {
      const d = haversineKm(last.lat, last.lng, p.lat, p.lng);
      if (d < bestD) {
        bestD = d;
        best = idx;
      }
    });
    path.push(remaining.splice(best, 1)[0]);
  }
  return path;
}

function pathDistance(path) {
  let d = 0;
  for (let i = 1; i < path.length; i++) {
    d += haversineKm(path[i - 1].lat, path[i - 1].lng, path[i].lat, path[i].lng);
  }
  return d;
}

function twoOpt(path) {
  if (path.length < 4) return path;
  let best = path.slice();
  let improved = true;
  while (improved) {
    improved = false;
    for (let i = 1; i < best.length - 2; i++) {
      for (let k = i + 1; k < best.length - 1; k++) {
        const candidate = best.slice(0, i).concat(best.slice(i, k + 1).reverse(), best.slice(k + 1));
        if (pathDistance(candidate) + 0.0001 < pathDistance(best)) {
          best = candidate;
          improved = true;
        }
      }
    }
  }
  return best;
}

function packByCapacity(stops, vehicleCapacity) {
  const cap = Number(vehicleCapacity || 500);
  const vehicles = [];
  let current = [];
  let weight = 0;
  for (const stop of stops) {
    const w = Number(stop.weightKg || 0);
    if (current.length && weight + w > cap) {
      vehicles.push(current);
      current = [];
      weight = 0;
    }
    current.push(stop);
    weight += w;
  }
  if (current.length) vehicles.push(current);
  return vehicles;
}

function optimizeRoute({ pickupLocations = [], deliveryLocations = [], vehicleCapacity = 500, priority = [] }) {
  const pickups = pickupLocations.map((p, i) => ({
    id: p.id || `pickup-${i}`,
    type: 'pickup',
    label: p.label || p.name || `Pickup ${i + 1}`,
    lat: Number(p.lat ?? p.latitude),
    lng: Number(p.lng ?? p.longitude),
    weightKg: Number(p.weightKg || p.weight || 0),
    priority: Number(p.priority || 0),
  }));
  const drops = deliveryLocations.map((p, i) => ({
    id: p.id || `drop-${i}`,
    type: 'drop',
    label: p.label || p.name || `Delivery ${i + 1}`,
    lat: Number(p.lat ?? p.latitude),
    lng: Number(p.lng ?? p.longitude),
    weightKg: Number(p.weightKg || p.weight || 0),
    priority: Number(p.priority || 0),
  }));

  const all = [...pickups, ...drops].filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  all.sort((a, b) => (b.priority || 0) - (a.priority || 0));
  if (priority && priority.length) {
    all.sort((a, b) => {
      const ia = priority.indexOf(a.id);
      const ib = priority.indexOf(b.id);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
  }

  const batches = packByCapacity(all, vehicleCapacity);
  const vehicles = batches.map((batch, idx) => {
    const nn = nearestNeighbor(batch);
    const improved = twoOpt(nn);
    const distanceKm = Number(pathDistance(improved).toFixed(2));
    return {
      vehicle: idx + 1,
      distanceKm,
      estimatedMinutes: Math.round((distanceKm / 30) * 60),
      stops: improved.map((s, order) => ({
        order: order + 1,
        type: s.type,
        label: s.label,
        lat: s.lat,
        lng: s.lng,
        weightKg: s.weightKg,
      })),
    };
  });

  const totalDistanceKm = Number(vehicles.reduce((s, v) => s + v.distanceKm, 0).toFixed(2));
  return {
    algorithm: 'haversine + nearest-neighbor + 2-opt (local fallback)',
    vehicleCapacityKg: Number(vehicleCapacity),
    totalDistanceKm,
    vehicles,
  };
}

module.exports = { optimizeRoute, haversineKm };
