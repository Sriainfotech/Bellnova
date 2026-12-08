import { api, post, once, state, today, log } from './lib.mjs';
const P = (n) => `+9199999${n}`;
const { murthiOrg, mv, mem } = state;
const pdf = (l) => Buffer.from(`%PDF-1.4\n1 0 obj<</Title(${l})>>endobj\ntrailer<<>>\n%%EOF\n`);
async function renew(key, body) {
  return once(key, async () => {
    const d = (await post(P(30001), `/organizations/${murthiOrg}/compliance-documents`, body)).body;
    const form = new FormData();
    form.append('file', new Blob([pdf(body.documentNumber)], { type: 'application/pdf' }), 'renewal.pdf');
    await api(P(30001), 'POST', `/organizations/${murthiOrg}/compliance-documents/${d.id}/files`, { form });
    return d.id;
  });
}
// the insurance of AP26AB1001 (expires in 20 days) is renewed early and waits for the reviewer
await renew('renew.ins', { subjectType: 'VEHICLE', subjectId: mv.a, documentType: 'VEHICLE_INSURANCE', documentNumber: 'POL-AP26AB1001-R2', issuingAuthority: 'National Insurance (sample)', issueDate: today(), expiryDate: today(385) });
log('renewal waiting');
