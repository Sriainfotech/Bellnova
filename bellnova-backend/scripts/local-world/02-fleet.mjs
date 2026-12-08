import { api, get, post, put, patch, once, state, save, today, log } from './lib.mjs';
const NPR = '+919999920003';
const P = (n) => `+9199999${n}`;
const { murthiOrg, lifeOrg, coastOrg, mem, eq } = state;
const owners = { [murthiOrg]: P(30001), [lifeOrg]: P(30011), [coastOrg]: P(30021) };
const pdf = (label) => Buffer.from(`%PDF-1.4\n1 0 obj<</Title(${label})>>endobj\ntrailer<<>>\n%%EOF\n`);

async function addDoc(org, body) {
  const key = `doc.${body.subjectId}.${body.documentType}`;
  return once(key, async () => {
    const d = (await post(owners[org], `/organizations/${org}/compliance-documents`, body)).body;
    const form = new FormData();
    form.append('file', new Blob([pdf(body.documentType + '-' + body.documentNumber)], { type: 'application/pdf' }), `${body.documentType.toLowerCase()}.pdf`);
    await api(owners[org], 'POST', `/organizations/${org}/compliance-documents/${d.id}/files`, { form });
    return d.id;
  });
}
const verify = (org, id, k) => once(`ver.${k}`, async () => post(NPR, `/organizations/${org}/compliance-documents/${id}/verification`, { decision: 'VERIFY' }).then(() => 1));
const vehicleDocs = async (org, vId, reg, { insurance = 365, permit = 365, fitness = 365, rc = 3650 } = {}, verifyAll = true) => {
  const ids = [];
  for (const [type, num, auth, days] of [
    ['VEHICLE_RC', `RC-${reg}`, 'RTO Nellore', rc],
    ['VEHICLE_INSURANCE', `POL-${reg}`, 'National Insurance (sample)', insurance],
    ['VEHICLE_PERMIT', `PRM-${reg}`, 'RTO Nellore', permit],
    ['VEHICLE_FITNESS', `FIT-${reg}`, 'RTO Nellore', fitness],
  ]) {
    ids.push(await addDoc(org, { subjectType: 'VEHICLE', subjectId: vId, documentType: type, documentNumber: num, issuingAuthority: auth, issueDate: today(-200), expiryDate: today(days) }));
  }
  if (verifyAll) for (const [i, id] of ids.entries()) await verify(org, id, `${vId}.${i}`);
  return ids;
};
const vehicle = (org, key, reg, category, make, model, year) =>
  once(`veh.${key}`, async () => (await post(owners[org], `/organizations/${org}/vehicles`, { registrationNumber: reg, serviceCategory: category, make, model, manufactureYear: year })).body.id);
const equip = (org, vId, items) => once(`eqp.${vId}`, async () => put(owners[org], `/organizations/${org}/vehicles/${vId}/equipment`, { items: items.map((i) => ({ equipmentItemId: eq[i], isPresent: true })) }).then(() => 1));
const submit = (org, type, id, k) => once(`sub.${k}`, async () => post(owners[org], `/organizations/${org}/compliance/submit`, { subjectType: type, subjectId: id }).then(() => 1));
const review = (org, type, id, decision, reason, k) => once(`rev.${k}`, async () => post(NPR, `/organizations/${org}/compliance/reviews`, { subjectType: type, subjectId: id, decision, ...(reason ? { reason } : {}) }).then(() => 1));
const crewDocs = async (org, mId, who, { licence = 700, withId = false } = {}) => {
  const lic = await addDoc(org, { subjectType: 'CREW', subjectId: mId, documentType: 'DRIVING_LICENCE', documentNumber: `AP26${String(2018000000 + Math.abs(hash(who)) % 999999)}`, issuingAuthority: 'RTO Nellore', issueDate: today(-900), expiryDate: today(licence) });
  let gid = null;
  if (withId) gid = await addDoc(org, { subjectType: 'CREW', subjectId: mId, documentType: 'GOVERNMENT_ID', documentNumber: `${1000 + Math.abs(hash(who)) % 8999} ${2000 + Math.abs(hash(who + 'x')) % 7999} ${3000 + Math.abs(hash(who + 'y')) % 6999}` });
  return { lic, gid };
};
const hash = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7);

// ============ Murthi Ambulance Services: fully approved, 3 vehicles, 3 crew
await once('prof.murthi', async () => put(owners[murthiOrg], `/organizations/${murthiOrg}/partner-profile`, { legalName: 'Murthi Ambulance Services Pvt Ltd', registeredAddress: '12-3-45, Trunk Road, Nellore, Andhra Pradesh', operatingCity: 'Nellore' }).then(() => 1));
const pd1 = await addDoc(murthiOrg, { subjectType: 'PARTNER', subjectId: murthiOrg, documentType: 'PARTNER_KYC', documentNumber: 'KYC-MUR-0001' });
const pd2 = await addDoc(murthiOrg, { subjectType: 'PARTNER', subjectId: murthiOrg, documentType: 'PARTNER_GST', documentNumber: '37AAAAA0000A1Z5' });
await verify(murthiOrg, pd1, 'm.p1'); await verify(murthiOrg, pd2, 'm.p2');
const mv = {
  a: await vehicle(murthiOrg, 'm1', 'AP26AB1001', 'BLS', 'Force', 'Traveller', 2023),
  b: await vehicle(murthiOrg, 'm2', 'AP26AB1002', 'BLS', 'Tata', 'Winger', 2022),
  c: await vehicle(murthiOrg, 'm3', 'AP26AB1003', 'ALS', 'Mahindra', 'Bolero Neo', 2024),
};
await vehicleDocs(murthiOrg, mv.a, 'AP26AB1001', { insurance: 20 }); // insurance expires in 20 days -> A-06
await vehicleDocs(murthiOrg, mv.b, 'AP26AB1002', { permit: 60 });
await vehicleDocs(murthiOrg, mv.c, 'AP26AB1003');
await equip(murthiOrg, mv.a, ['oxy', 'str', 'fak']); await equip(murthiOrg, mv.b, ['oxy', 'str', 'fak']);
await equip(murthiOrg, mv.c, ['oxy', 'str', 'fak', 'suc', 'aed', 'vent']);
for (const [k, v] of Object.entries(mv)) { await submit(murthiOrg, 'VEHICLE', v, `mv.${k}`); await review(murthiOrg, 'VEHICLE', v, 'APPROVE', null, `mv.${k}`); }
const crewM = { imran: await crewDocs(murthiOrg, mem.imran, 'imran', { withId: true }), deepak: await crewDocs(murthiOrg, mem.deepak, 'deepak', { licence: 40 }), raviS: await crewDocs(murthiOrg, mem.raviS, 'raviS') };
for (const k of Object.keys(crewM)) {
  await verify(murthiOrg, crewM[k].lic, `crew.${k}.l`); if (crewM[k].gid) await verify(murthiOrg, crewM[k].gid, `crew.${k}.g`);
  await submit(murthiOrg, 'CREW', mem[k], `crew.${k}`); await review(murthiOrg, 'CREW', mem[k], 'APPROVE', null, `crew.${k}`);
}
await submit(murthiOrg, 'PARTNER', murthiOrg, 'mp'); await review(murthiOrg, 'PARTNER', murthiOrg, 'APPROVE', null, 'mp');
log('Murthi done');

// ============ LifeLine Rescue Nellore: one approved vehicle, one waiting for review, one crew returned
await once('prof.life', async () => put(owners[lifeOrg], `/organizations/${lifeOrg}/partner-profile`, { legalName: 'LifeLine Rescue Nellore LLP', registeredAddress: '8-1-22, Stonehousepet, Nellore, Andhra Pradesh', operatingCity: 'Nellore' }).then(() => 1));
const l1 = await addDoc(lifeOrg, { subjectType: 'PARTNER', subjectId: lifeOrg, documentType: 'PARTNER_KYC', documentNumber: 'KYC-LIF-0001' });
await verify(lifeOrg, l1, 'l.p1');
const lv = { a: await vehicle(lifeOrg, 'l1', 'AP26CD2001', 'BLS', 'Force', 'Traveller', 2021), b: await vehicle(lifeOrg, 'l2', 'AP26CD2002', 'ALS', 'Tata', 'Winger', 2023) };
await vehicleDocs(lifeOrg, lv.a, 'AP26CD2001'); await equip(lifeOrg, lv.a, ['oxy', 'str', 'fak']);
await submit(lifeOrg, 'VEHICLE', lv.a, 'lv.a'); await review(lifeOrg, 'VEHICLE', lv.a, 'APPROVE', null, 'lv.a');
await vehicleDocs(lifeOrg, lv.b, 'AP26CD2002', {}, false); // uploaded, not yet verified
await equip(lifeOrg, lv.b, ['oxy', 'str', 'fak', 'suc', 'aed', 'vent']);
await submit(lifeOrg, 'VEHICLE', lv.b, 'lv.b'); // waits in the review queue
const sc = await crewDocs(lifeOrg, mem.suresh, 'suresh', { licence: 500 });
await verify(lifeOrg, sc.lic, 'crew.suresh.l'); await submit(lifeOrg, 'CREW', mem.suresh, 'crew.suresh'); await review(lifeOrg, 'CREW', mem.suresh, 'APPROVE', null, 'crew.suresh');
const kc = await crewDocs(lifeOrg, mem.kiran, 'kiran', { licence: 300 }); // submitted, then returned
await verify(lifeOrg, kc.lic, 'crew.kiran.l'); await submit(lifeOrg, 'CREW', mem.kiran, 'crew.kiran.1');
await review(lifeOrg, 'CREW', mem.kiran, 'RETURN', 'Please add a government ID and a police verification certificate before approval.', 'crew.kiran.r');
await submit(lifeOrg, 'PARTNER', lifeOrg, 'lp'); await review(lifeOrg, 'PARTNER', lifeOrg, 'APPROVE', null, 'lp');
log('LifeLine done');

// ============ Coastal Care: profile and a draft vehicle only (nothing submitted)
await once('prof.coast', async () => put(owners[coastOrg], `/organizations/${coastOrg}/partner-profile`, { legalName: 'Coastal Care Ambulances', registeredAddress: '4-5-6, Beach Road, Krishnapatnam, Nellore district', operatingCity: 'Nellore' }).then(() => 1));
const cv = await vehicle(coastOrg, 'c1', 'AP26EF3001', 'PATIENT_TRANSPORT', 'Maruti', 'Eeco', 2022);
await addDoc(coastOrg, { subjectType: 'VEHICLE', subjectId: cv, documentType: 'VEHICLE_RC', documentNumber: 'RC-AP26EF3001', issuingAuthority: 'RTO Nellore', issueDate: today(-300), expiryDate: today(3000) });
Object.assign(state, { mv, lv, cv }); save();
log('Coastal done');
