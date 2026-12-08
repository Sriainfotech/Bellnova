import { api, get, post, once, state, save, idem, sleep, log } from './lib.mjs';
const P = (n) => `+9199999${n}`;
const ROHAN = P(20001), GAJALA = P(20006), VENKY = P(20007);
const { murthiOrg, lifeOrg, mem, mv, lv, mahavirId, cityCare } = state;
const D = {
  imran: { phone: P(30002), org: murthiOrg, vehicle: mv.a, at: [14.44, 79.98] },
  deepak: { phone: P(30003), org: murthiOrg, vehicle: mv.b, at: [14.46, 79.99] },
  raviS: { phone: P(30004), org: murthiOrg, vehicle: mv.c, at: [14.435, 79.97] },
  suresh: { phone: P(30012), org: lifeOrg, vehicle: lv.a, at: [14.49, 80.01] },
};
const PAT = { p1: P(50001), p2: P(50002), p3: P(50003), p4: P(50004), p5: P(50005), p6: P(50006) };
const DESK = { mahavir: P(40002), citycare: P(40022) };
const PLACES = {
  stationRoad: { lat: 14.4426, lng: 79.9865, address: 'Station Road, Nellore' },
  magunta: { lat: 14.4581, lng: 79.9722, address: 'Magunta Layout, Nellore' },
  stonehouse: { lat: 14.4519, lng: 79.9794, address: 'Stonehousepet, Nellore' },
  dargamitta: { lat: 14.4339, lng: 79.9913, address: 'Dargamitta, Nellore' },
  vedayapalem: { lat: 14.4702, lng: 79.9958, address: 'Vedayapalem, Nellore' },
  mahavir: { lat: 14.45, lng: 79.97, address: 'Mahavir Hospital, Nellore' },
  cityCare: { lat: 14.43, lng: 80.005, address: 'Nellore City Care Hospital, Nellore' },
  gudur: { lat: 14.1479, lng: 79.8517, address: 'Gudur town' },
};
const dp = (d, p) => `/organizations/${D[d].org}/driver${p}`;
const beat = (d, [lat, lng] = D[d].at) => post(D[d].phone, dp(d, '/location'), { lat, lng, accuracyM: 8, batteryPercent: 76, networkType: '4G', recordedAt: new Date().toISOString() });
const online = async (d) => { await post(D[d].phone, dp(d, '/shift'), { vehicleId: D[d].vehicle }, { allow: [409] }); await beat(d); };
const refreshAll = async (names = Object.keys(D)) => { for (const d of names) await beat(d); };
const ref = (await get(PAT.p1, '/bookings/reference-data'));
log('reference-data keys:', Object.keys(ref).join(','), '| cancel reasons:', (ref.cancellationReasons ?? []).map((r) => r.code).join(','));

async function offerHolder() {
  for (let i = 0; i < 12; i++) {
    for (const d of Object.keys(D)) {
      const o = (await get(D[d].phone, dp(d, '/offers/current'))).offer;
      if (o) return { d, offer: o };
    }
    await sleep(500);
  }
  return null;
}
async function book(who, { category = 'BLS', from, to, contact, patientName, mobilityNeeds, notes, org }) {
  const body = { serviceCategory: category, pickup: from, destination: to, contactPhone: contact, ...(patientName ? { patientName } : {}), ...(mobilityNeeds ? { mobilityNeeds } : {}), ...(notes ? { notes } : {}) };
  const path = org ? `/organizations/${org}/bookings` : '/bookings';
  const r = await post(who, path, body, { headers: { 'Idempotency-Key': idem() } });
  return r.body;
}
const status = (d, id, s) => post(D[d].phone, dp(d, `/bookings/${id}/status`), { status: s });
async function drive(d, id, route) {
  await status(d, id, 'EN_ROUTE'); await sleep(150);
  await status(d, id, 'ARRIVED'); await sleep(150);
  await status(d, id, 'ON_TRIP');
  for (const pt of route) { await beat(d, pt); await sleep(150); }
}
async function finish(d, id, dest) {
  await beat(d, dest);
  await status(d, id, 'AT_DESTINATION'); await sleep(150);
  await status(d, id, 'COMPLETED');
  D[d].at = dest;
}
async function accept(d, offer) { await post(D[d].phone, dp(d, `/offers/${offer.id}/accept`)); }
const ll = (p) => [p.lat, p.lng];
const mid = (a, b) => [(a.lat + b.lat) / 2, (a.lng + b.lng) / 2];

async function completed(key, who, spec, { decline = false, contact } = {}) {
  return once(`trip.${key}`, async () => {
    await refreshAll();
    const b = await book(who, { contact: contact ?? who, ...spec });
    let h = await offerHolder();
    if (!h) throw new Error(`no offer for ${key}: ${b.reference} ${b.status}`);
    if (decline) {
      await post(D[h.d].phone, dp(h.d, `/offers/${h.offer.id}/decline`), {}, { allow: [400, 409] });
      await refreshAll();
      h = await offerHolder();
      if (!h) throw new Error(`no second offer for ${key}`);
    }
    await accept(h.d, h.offer);
    await drive(h.d, b.id, [mid(spec.from, spec.to)]);
    await finish(h.d, b.id, ll(spec.to));
    log(`  ${key}: ${b.reference} completed by ${h.d}`);
    return { id: b.id, reference: b.reference, driver: h.d, org: spec.org ?? null, who };
  });
}

for (const d of Object.keys(D)) await online(d);

// ---- completed trips (patients, hospital desks)
const T = {};
T.t1 = await completed('t1', PAT.p1, { category: 'BLS', from: PLACES.stationRoad, to: PLACES.mahavir, patientName: 'Lakshmi Devi', mobilityNeeds: 'Can walk with help' });
T.t2 = await completed('t2', PAT.p2, { category: 'ALS', from: PLACES.magunta, to: PLACES.cityCare, patientName: 'Ravi Teja (father)', notes: 'Chest pain, needs oxygen on the way' });
T.t3 = await completed('t3', PAT.p3, { category: 'BLS', from: PLACES.dargamitta, to: PLACES.mahavir, patientName: 'Anil Kumar', mobilityNeeds: 'Stretcher' }, { decline: true });
T.t4 = await completed('t4', DESK.mahavir, { category: 'BLS', from: PLACES.mahavir, to: PLACES.cityCare, patientName: 'Inter-hospital transfer (Ward 3)', org: mahavirId, mobilityNeeds: 'Stretcher' }, { contact: P(40002) });
T.t5 = await completed('t5', DESK.citycare, { category: 'ALS', from: PLACES.cityCare, to: PLACES.mahavir, patientName: 'Cardiac patient, transfer for cath lab', org: cityCare }, { contact: P(40022) });
T.t6 = await completed('t6', PAT.p4, { category: 'BLS', from: PLACES.stonehouse, to: PLACES.mahavir, patientName: 'Padmavathi' });
T.t7 = await completed('t7', PAT.p5, { category: 'BLS', from: PLACES.vedayapalem, to: PLACES.cityCare, patientName: 'Srinivas Reddy' });
T.t8 = await completed('t8', PAT.p6, { category: 'ALS', from: PLACES.stationRoad, to: PLACES.cityCare, patientName: 'Haritha' });
state.trips = { ...(state.trips ?? {}), ...T }; save();

// ---- cancelled by the patient
await once('trip.cancelled', async () => {
  await refreshAll();
  const b = await book(PAT.p4, { contact: PAT.p4, category: 'BLS', from: PLACES.stonehouse, to: PLACES.mahavir, patientName: 'Padmavathi' });
  await post(PAT.p4, `/bookings/${b.id}/cancel`, { reasonCode: 'NO_LONGER_REQUIRED', reason: 'Family arranged a private car' });
  state.trips.cancelled = { id: b.id, reference: b.reference }; save();
  return b.id;
});
// ---- nobody eligible (no approved patient-transport vehicle): needs attention in dispatch
await once('trip.noveh', async () => {
  const b = await book(PAT.p2, { contact: PAT.p2, category: 'PATIENT_TRANSPORT', from: PLACES.gudur, to: PLACES.cityCare, patientName: 'Ravi Teja (mother)', mobilityNeeds: 'Wheelchair, scheduled check-up' });
  state.trips.noveh = { id: b.id, reference: b.reference }; save();
  return b.id;
});
log('queue after cancel/noveh:', JSON.stringify((await get(GAJALA, '/dispatch/queue')).map((q) => [q.reference, q.status, q.needsAttention])));
