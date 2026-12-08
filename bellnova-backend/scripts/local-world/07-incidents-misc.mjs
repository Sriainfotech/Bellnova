import { get, post, once, state, save, log } from './lib.mjs';
const P = (n) => `+9199999${n}`;
const ROHAN = P(20001), NPR = P(20003), GAJALA = P(20006), VENKY = P(20007), IMRAN = P(30002), SURESH = P(30012);
const T = state.trips;
const driverInc = (phone, org, body) => post(phone, `/organizations/${org}/driver/incidents`, body).then((r) => r.body);

const i1 = await once('inc.equip', async () => (await driverInc(IMRAN, state.murthiOrg, { category: 'EQUIPMENT_FAILURE', severity: 'MEDIUM', description: 'Oxygen regulator is leaking at the joint; switched to the spare cylinder.', bookingId: T.t3.id })).id);
const i2 = await once('inc.late', async () => (await post(GAJALA, '/incidents', { category: 'LATE_ARRIVAL', severity: 'HIGH', description: 'Patient waited far longer than quoted after the first driver declined.', bookingId: T.t3.id })).body.id);
const i3 = await once('inc.safety', async () => (await post(GAJALA, '/incidents', { category: 'SAFETY_THREAT', severity: 'CRITICAL', description: 'Crowd gathered at the pickup and blocked the road; crew asked for support.', location: { lat: 14.4426, lng: 79.9865 } })).body.id);
const i4 = await once('inc.breakdown', async () => (await driverInc(SURESH, state.lifeOrg, { category: 'BREAKDOWN', severity: 'LOW', description: 'Minor tyre puncture while returning empty; fixed on site in 20 minutes.' })).id);
await once('inc.work', async () => {
  await post(VENKY, `/incidents/${i1}/acknowledge`); await post(VENKY, `/incidents/${i1}/notes`, { note: 'Spare cylinder in use. Asked the partner to replace the regulator before the next shift.' });
  await post(VENKY, `/incidents/${i1}/status`, { status: 'INVESTIGATING', note: 'Waiting for the partner to confirm the replacement.' });
  await post(VENKY, `/incidents/${i2}/acknowledge`); await post(VENKY, `/incidents/${i2}/notes`, { note: 'Linked to the complaint on this booking.' });
  await post(VENKY, `/incidents/${i4}/acknowledge`); await post(VENKY, `/incidents/${i4}/status`, { status: 'RESOLVED', note: 'Tyre fixed, vehicle back online.' });
  await post(VENKY, `/incidents/${i4}/close`);
  return 1;
});
log('incidents ok (critical one left unacknowledged on purpose)');

// access request: Gajala asks for a screen her role does not include; Rohan decides
await once('access.req', async () => {
  const r = (await post(GAJALA, '/iam/access-requests', { screenId: 'F-01', reason: 'I need to see which trips are waiting for payment while I dispatch.' })).body;
  await post(ROHAN, `/iam/access-requests/${r.id}/decision`, { decision: 'REJECT', reason: 'Finance screens stay with the finance team; ask Finance for a summary.' });
  return r.id;
});
await once('access.req2', async () => (await post(GAJALA, '/iam/access-requests', { screenId: 'N-02', reason: 'Would like to see waiting times by hour for shift planning.' })).body.id);

// reminders for documents that expire soon, and the nightly checks once
await once('sweep', async () => (await post(NPR, '/compliance/expiry-sweep')).body ?? 1);
await post(ROHAN, '/admin/notifications/process', {}, { allow: [400, 404] });
log('misc ok');
