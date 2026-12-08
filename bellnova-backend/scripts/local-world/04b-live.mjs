import { get, post, once, state, save, idem, sleep, log } from './lib.mjs';
const P = (n) => `+9199999${n}`;
const { murthiOrg, lifeOrg, mv, lv } = state;
const D = { deepak: { phone: P(30003), org: murthiOrg, at: [14.46, 79.99] }, suresh: { phone: P(30012), org: lifeOrg, at: [14.49, 80.01] }, imran: { phone: P(30002), org: murthiOrg, at: [14.44, 79.98] }, raviS: { phone: P(30004), org: murthiOrg, at: [14.435, 79.97] } };
const dp = (d, p) => `/organizations/${D[d].org}/driver${p}`;
const beat = (d, [lat, lng] = D[d].at) => post(D[d].phone, dp(d, '/location'), { lat, lng, accuracyM: 8, batteryPercent: 70, networkType: '4G', recordedAt: new Date().toISOString() });
const PL = { a: { lat: 14.4519, lng: 79.9794, address: 'Stonehousepet, Nellore' }, h: { lat: 14.45, lng: 79.97, address: 'Mahavir Hospital, Nellore' }, b: { lat: 14.4702, lng: 79.9958, address: 'Vedayapalem, Nellore' }, c: { lat: 14.43, lng: 80.005, address: 'Nellore City Care Hospital, Nellore' } };
async function holder(names) {
  for (let i = 0; i < 12; i++) { for (const d of names) { const o = (await get(D[d].phone, dp(d, '/offers/current'))).offer; if (o) return { d, o }; } await sleep(500); }
}
const live = async (key, who, spec, names, steps) => once(`live.${key}`, async () => {
  for (const d of Object.keys(D)) await beat(d);
  const b = (await post(who, '/bookings', { contactPhone: who, serviceCategory: 'BLS', pickup: spec.from, destination: spec.to, patientName: spec.name }, { headers: { 'Idempotency-Key': idem() } })).body;
  const h = await holder(names);
  await post(D[h.d].phone, dp(h.d, `/offers/${h.o.id}/accept`));
  for (const s of steps) { await post(D[h.d].phone, dp(h.d, `/bookings/${b.id}/status`), { status: s }); await sleep(150); }
  await beat(h.d, [spec.from.lat + 0.002, spec.from.lng + 0.002]);
  log(`  ${key}: ${b.reference} with ${h.d}, last step ${steps.at(-1)}`);
  return { id: b.id, reference: b.reference, driver: h.d };
});
// two Murthi/LifeLine BLS cars are free: one trip in progress, one on its way to the patient
state.live = state.live ?? {};
state.live.onTrip = await live('onTrip', P(50003), { from: PL.a, to: PL.h, name: 'Anil Kumar (second trip)' }, ['imran', 'deepak', 'suresh', 'raviS'], ['EN_ROUTE', 'ARRIVED', 'ON_TRIP']);
state.live.enRoute =await live('enRoute', P(50001), { from: PL.b, to: PL.c, name: 'Lakshmi Devi (follow-up)' }, ['deepak','suresh'], ['EN_ROUTE']);
save();
log('overview:', JSON.stringify(await get(P(20006), '/dispatch/overview')).slice(0, 400));
