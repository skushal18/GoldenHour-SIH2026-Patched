'use strict';
/* Hospitals that can receive cases (an active ER desk login), where their
   desk says they are, with their last reported capacity. */
const { getAccounts } = require('../store');
const directory = require('./directoryService');
const deskLocation = require('./deskLocationService');
const capacity = require('./capacityService');
const { haversine } = require('./hospitalIndex');

async function activeHospitals() {
  const ids = await getAccounts().activeHospitalIds();
  return ids.map(id => {
    const h = directory.getActive(id);
    const end = deskLocation.effective(id);
    if (!h || !end) return null;
    return { hospital_id: Number(id), name: h.name, lat: end.lat, lng: end.lng, capacity: capacity.get(id) || null };
  }).filter(Boolean);
}
async function activeHospitalsNear(lat, lng, km) {
  return (await activeHospitals())
    .map(h => Object.assign(h, { distance_km: Math.round(haversine(lat, lng, h.lat, h.lng) * 10) / 10 }))
    .filter(h => h.distance_km <= km)
    .sort((a, b) => a.distance_km - b.distance_km);
}
module.exports = { activeHospitals, activeHospitalsNear };
