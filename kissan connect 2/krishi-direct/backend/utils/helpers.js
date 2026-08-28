function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function rupees(n) {
  const v = Number(n || 0);
  return `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: 0 })}`;
}

function orderNumber() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const r = Math.floor(1000 + Math.random() * 9000);
  return `KD-${y}${m}${day}-${r}`;
}

function consumerPrice(farmer, logistics, platform) {
  return Number(farmer) + Number(logistics) + Number(platform);
}

const STATUS_FLOW = [
  'pending_payment',
  'paid',
  'farmer_confirmed',
  'pickup',
  'in_transit',
  'out_for_delivery',
  'delivered',
];

module.exports = { haversineKm, rupees, orderNumber, consumerPrice, STATUS_FLOW };
