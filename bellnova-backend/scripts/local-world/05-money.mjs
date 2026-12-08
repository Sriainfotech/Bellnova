import fs from 'node:fs';
import { createHmac, randomUUID } from 'node:crypto';
import { BASE, get, post, api, once, state, save, idem, today, log } from './lib.mjs';
const P = (n) => `+9199999${n}`;
const BHOG = P(20004), SNEHA = P(20005);
const env = fs.readFileSync('c:/Users/darla/OneDrive/Desktop/Bellnova CORE/Bellnova/bellnova-backend/.env', 'utf8');
const secret = env.match(/^PAYMENT_TEST_WEBHOOK_SECRET=(.*)$/m)[1].trim();
const T = state.trips;
const bill = (id) => get(BHOG, `/finance/bookings/${id}/bill`);
async function webhook(type, bookingId, amountPaise, extra = {}) {
  const body = JSON.stringify({ eventId: `evt_${randomUUID()}`, type, bookingId, amountPaise, reference: `pay_${randomUUID().slice(0, 12)}`, ...extra });
  const res = await fetch(`${BASE}/payments/webhooks/test`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-signature': createHmac('sha256', secret).update(body).digest('hex') }, body });
  if (res.status !== 200) throw new Error(`webhook ${type} -> ${res.status} ${await res.text()}`);
}
const total = async (t) => (await bill(t.id)).invoice.totalPaise;
const capture = (t, who = BHOG) => post(who, `/finance/bookings/${t.id}/payments/capture`, { reason: 'Gateway authorisation confirmed; capturing' }, { headers: { 'Idempotency-Key': idem() } });

// t1: card payment authorised then captured
await once('pay.t1', async () => { await webhook('payment.authorised', T.t1.id, await total(T.t1)); await capture(T.t1); return 1; });
// t3: captured, then a partial refund with a credit note
await once('pay.t3', async () => {
  await webhook('payment.authorised', T.t3.id, await total(T.t3)); await capture(T.t3);
  const pay = (await bill(T.t3.id)).payments.find((p) => p.status === 'SUCCEEDED');
  await post(BHOG, `/finance/payments/${pay.id}/refunds`, { amountPaise: 20000, reason: 'Ambulance arrived late; goodwill partial refund' }, { headers: { 'Idempotency-Key': idem() } });
  return 1;
});
// t7: LifeLine partner trip, captured
await once('pay.t7', async () => { await webhook('payment.authorised', T.t7.id, await total(T.t7)); await capture(T.t7); return 1; });
// t8: authorised and waiting for Finance to capture
await once('pay.t8', async () => { await webhook('payment.authorised', T.t8.id, await total(T.t8)); return 1; });
// t6: the bank declined, retry link sent
await once('pay.t6', async () => { await webhook('payment.failed', T.t6.id, await total(T.t6), { reason: 'Declined by the bank' }); await post(BHOG, `/finance/bookings/${T.t6.id}/payments/retry-link`, {}); return 1; });
// t2: the crew collected cash
await once('pay.t2', async () => {
  const d = { phone: P(30004), org: state.murthiOrg };
  await post(d.phone, `/organizations/${d.org}/driver/bookings/${T.t2.id}/cash`, { amountPaise: await total(T.t2) });
  return 1;
});
log('payments ok');

// cancellation charge on the cancelled booking (rule was signed off in the config step)
await once('pay.cancelled', async () => { await post(BHOG, `/finance/bookings/${T.cancelled.id}/cancellation-charge`, { reason: 'Cancelled after an ambulance was already searching; charged by the cancellation rule' }); return 1; });

// hospitals on credit: one invoice per hospital for today's trips
const hi = {};
await once('hinv.mahavir', async () => {
  const d = (await post(BHOG, '/finance/hospital-invoices', { hospitalOrganizationId: state.mahavirId, periodStart: today(), periodEnd: today() })).body;
  await post(BHOG, `/finance/hospital-invoices/${d.id}/issue`, { reason: 'Period closed; issuing to the hospital' });
  await post(BHOG, `/finance/hospital-invoices/${d.id}/payments`, { reference: `NEFT-MAH-${Date.now() % 1e6}`, amountPaise: d.totalPaise, reason: 'Bank transfer received' });
  return d.id;
});
await once('hinv.citycare', async () => {
  const d = (await post(BHOG, '/finance/hospital-invoices', { hospitalOrganizationId: state.cityCare, periodStart: today(), periodEnd: today() })).body;
  await post(BHOG, `/finance/hospital-invoices/${d.id}/issue`, { reason: 'Period closed; issuing to the hospital' });
  return d.id;
});
log('hospital invoices ok');

// ledger corrections: a balanced adjustment approved by the second finance person, another left waiting
await once('ledger.approved', async () => {
  const a = (await post(BHOG, '/finance/ledger/adjustments', { bookingId: T.t7.id, reason: 'Reclassify a small rounding difference found while reconciling', lines: [{ account: 'CUSTOMER_RECEIVABLE', amountPaise: 150 }, { account: 'PLATFORM_REVENUE', amountPaise: 150 }] })).body;
  await post(SNEHA, `/finance/ledger/adjustments/${a.id}/approve`, { reason: 'Checked against the bank statement' });
  return a.id;
});
await once('ledger.pending', async () => (await post(BHOG, '/finance/ledger/adjustments', { bookingId: T.t1.id, reason: 'Gateway fee correction, waiting for the second person to check', lines: [{ account: 'CUSTOMER_RECEIVABLE', amountPaise: 300 }, { account: 'PLATFORM_REVENUE', amountPaise: 300 }] })).body.id);
log('ledger ok');
