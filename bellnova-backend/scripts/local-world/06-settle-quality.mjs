import { get, post, once, state, save, idem, today, log } from './lib.mjs';
const P = (n) => `+9199999${n}`;
const BHOG = P(20004), SNEHA = P(20005), GAJALA = P(20006), VENKY = P(20007), ROHAN = P(20001);
const T = state.trips;
const bill = (id) => get(BHOG, `/finance/bookings/${id}/bill`);

// ---- F-07 settlement cycle: Bhogeshvar prepares, Sneha approves and pays through the mock bank
const cycle = await once('cycle', async () => {
  const c = (await post(BHOG, '/finance/settlement-cycles', { periodStart: today(), periodEnd: today(), payoutDate: today(2) })).body;
  const calc = (await post(BHOG, `/finance/settlement-cycles/${c.id}/calculate`)).body;
  log('  calculated:', JSON.stringify(calc).slice(0, 300));
  await post(SNEHA, `/finance/settlement-cycles/${c.id}/approve`, { reason: 'Batches checked against paid bookings' }, { headers: { 'Idempotency-Key': idem() } });
  await post(SNEHA, `/finance/settlement-cycles/${c.id}/paid`, { reason: 'Payout file accepted by the mock bank' }, { headers: { 'Idempotency-Key': idem() } });
  return c.id;
});
log('cycle', cycle);

// ---- F-08 reconciliation: a gateway file built from real captured payments, plus two things that do not match
await once('recon.import', async () => {
  const rows = [];
  for (const k of ['t1', 't3', 't7']) {
    const b = await bill(T[k].id);
    const p = b.payments.find((x) => x.status === 'SUCCEEDED');
    const amount = k === 't7' ? p.amountPaise - 2500 : p.amountPaise; // t7: gateway settled less than we captured
    rows.push(`${p.providerReference},${amount},${today()}`);
  }
  const t8 = (await bill(T.t8.id)).payments[0]; // authorised, not captured yet
  rows.push(`${t8.providerReference},${t8.amountPaise},${today()}`);
  rows.push(`gw_unknown_${Date.now() % 100000},45000,${today()}`);
  const content = `provider_reference,amount_paise,settled_on\n${rows.join('\n')}\n`;
  const r = (await post(BHOG, '/finance/reconciliation/imports', { fileName: `gateway-settlement-${today()}.csv`, content })).body;
  log('  import:', JSON.stringify(r).slice(0, 300));
  return r.id ?? true;
});
const ex = await get(BHOG, '/finance/reconciliation/exceptions');
const exItems = ex.items ?? ex;
log('exceptions:', JSON.stringify(exItems.map((e) => [e.type ?? e.kind, e.status, e.id.slice(0, 6)])));
const unknown = exItems.find((e) => (e.type ?? e.kind) === 'UNKNOWN_REFERENCE' && e.status === 'OPEN');
if (unknown) await once('recon.resolve', async () => post(BHOG, `/finance/reconciliation/exceptions/${unknown.id}/resolve`, { action: 'ESCALATE_TO_GATEWAY', reason: 'We have no payment with this reference; asking the gateway what it belongs to' }).then(() => unknown.id));
const mismatch = exItems.find((e) => (e.type ?? e.kind) === 'AMOUNT_MISMATCH' && e.status === 'OPEN');
if (mismatch) await once('recon.resolve2', async () => post(BHOG, `/finance/reconciliation/exceptions/${mismatch.id}/resolve`, { action: 'DISPUTE_WITH_GATEWAY', reason: 'Gateway settled less than we captured; raised with the gateway' }).then(() => mismatch.id));

// ---- complaints and ratings (N-05/N-06 and A-10)
for (const [k, rating, comment] of [['t1', 5, 'The crew was calm and quick.'], ['t2', 4, 'Good care, a little slow to arrive.'], ['t3', 2, 'Waited too long for the ambulance.'], ['t6', 1, 'Payment failed twice and nobody told me.'], ['t7', 5, null], ['t8', 4, 'Professional crew.']]) {
  await once(`fb.${k}`, async () => post(T[k].who, `/bookings/${T[k].id}/feedback`, { rating, ...(comment ? { comment } : {}) }).then(() => 1));
}
const comp = {};
comp.late = await once('cmp.late', async () => (await post(T.t3.who, `/bookings/${T.t3.id}/complaints`, { category: 'SERVICE_DELAY', description: 'The ambulance took far longer than the app said it would.' })).body.id);
comp.bill = await once('cmp.bill', async () => (await post(T.t6.who, `/bookings/${T.t6.id}/complaints`, { category: 'BILLING', description: 'My payment failed and I was not told how to pay again.' })).body.id);
await once('cmp.conduct', async () => (await post(T.t2.who, `/bookings/${T.t2.id}/complaints`, { category: 'OTHER', description: 'Please thank the crew; they were very kind during a hard night.' })).body.id);
await once('cmp.claim', async () => { await post(ROHAN, `/complaints/${comp.late}/claim`); await post(ROHAN, `/complaints/${comp.late}/resolve`, { resolution: 'Spoke to the partner; the first driver declined and the search restarted. Explained to the patient and logged for training.' }); return 1; });
await once('cmp.claim2', async () => { await post(P(20003), `/complaints/${comp.bill}/claim`, undefined, { allow: [403] }); return 1; });
log('complaints ok');

// ---- incidents (reported by a driver and by the control room)
const cats = await get(ROHAN, '/incident-categories');
log('incident categories:', JSON.stringify((cats.items ?? cats).map((c) => c.code ?? c.key)));
