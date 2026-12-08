import { api, get, post, put, patch, once, state, save, today, log } from './lib.mjs';

const ROHAN = '+919999920001';
const NPR = '+919999920003'; // Nellore Pedha Reddy, Compliance & Quality (made by the user)
const P = (n) => `+9199999${n}`;
const PEOPLE = {
  // platform
  sheshu: [P(20002), 'Sheshu'],
  bhogeshvar: [P(20004), 'Bhogeshvar Rao'],
  sneha: [P(20005), 'Sneha Kulkarni'], // account made by the user without a name
  gajala: [P(20006), 'Gajala'],
  venky: [P(20007), 'Venky'],
  // hospitals
  nisha: [P(40001), 'Dr. Nisha Verma'],
  sameer: [P(40011), 'Dr. Sameer Joshi'],
  rahul: [P(40002), 'Rahul Jain'],
  anand: [P(40021), 'Dr. Anand Rao'],
  meena: [P(40022), 'Meena Kumari'],
  // partner 1
  murthi: [P(30001), 'Mecdonald Murthi'],
  imran: [P(30002), 'Imran Sheikh'],
  deepak: [P(30003), 'Deepak Yadav'],
  raviS: [P(30004), 'Ravi Shankar'],
  // partner 2
  farah: [P(30011), 'Farah Khan'],
  suresh: [P(30012), 'Suresh Babu'],
  kiran: [P(30013), 'Kiran Reddy'],
  // partner 3
  anitha: [P(30021), 'Anitha Rao'],
  // patients / callers
  p1: [P(50001), 'Lakshmi Devi'],
  p2: [P(50002), 'Ravi Teja'],
  p3: [P(50003), 'Anil Kumar'],
  p4: [P(50004), 'Padmavathi'],
  p5: [P(50005), 'Srinivas Reddy'],
  p6: [P(50006), 'Haritha'],
};
const ph = (k) => PEOPLE[k][0];

const me = async (phone) => get(phone, '/users/me');
async function setName(phone, name) {
  const m = await me(phone);
  if (!m.displayName) await patch(phone, '/users/me', { displayName: name });
}

const platform = (await me(ROHAN)).memberships.find((m) => m.organizationType === 'PLATFORM').organizationId;
const mahavir = (await get(ROHAN, '/admin/hospitals')).items.find((h) => /mahavir/i.test(h.name));
log('platform org', platform, '| existing hospital', mahavir?.name);

// ---- A-08: platform staff, added by Rohan
for (const [k, role] of [['sheshu', 'SUPER_ADMIN'], ['bhogeshvar', 'FINANCE'], ['gajala', 'DISPATCHER'], ['venky', 'SHIFT_SUPERVISOR']]) {
  await once(`staff.${k}`, async () => {
    await post(ROHAN, `/organizations/${platform}/memberships`, { phone: ph(k), roles: [role], reason: 'Onboarding the platform team (local setup)' });
    return role;
  });
}
await setName(P(20005), PEOPLE.sneha[1]);
for (const k of ['sheshu', 'bhogeshvar', 'gajala', 'venky']) await setName(ph(k), PEOPLE[k][1]);
log('platform staff ok');

// ---- hospitals
await setName(ph('nisha'), PEOPLE.nisha[1]);
await setName(ph('sameer'), PEOPLE.sameer[1]);
const mahavirId = mahavir.organizationId ?? mahavir.id;
await once('rahul.desk', async () => post(ROHAN, `/organizations/${mahavirId}/memberships`, { phone: ph('rahul'), roles: ['HOSPITAL_DESK_AGENT'], reason: 'Front-desk agent for emergency bookings' }).then(() => 1));
await setName(ph('rahul'), PEOPLE.rahul[1]);
for (const d of ['Emergency', 'Intensive care', 'Cardiology']) await once(`dept.mahavir.${d}`, async () => post(ROHAN, `/organizations/${mahavirId}/departments`, { name: d }, { allow: [409] }).then(() => 1));

const cityCare = await once('org.citycare', async () => (await post(ROHAN, '/organizations', { name: 'Nellore City Care Hospital', type: 'HOSPITAL', status: 'SETUP_PENDING', reason: 'New hospital onboarding (local setup)' })).body.id);
await once('citycare.admin', async () => post(ROHAN, `/organizations/${cityCare}/memberships`, { phone: ph('anand'), roles: ['HOSPITAL_ADMIN'], reason: 'Hospital administrator' }).then(() => 1));
await once('citycare.desk', async () => post(ROHAN, `/organizations/${cityCare}/memberships`, { phone: ph('meena'), roles: ['HOSPITAL_DESK_AGENT'], reason: 'Front-desk agent' }).then(() => 1));
await setName(ph('anand'), PEOPLE.anand[1]);
await setName(ph('meena'), PEOPLE.meena[1]);
await once('citycare.active', async () => post(ROHAN, `/organizations/${cityCare}/status`, { status: 'ACTIVE', reason: 'Hospital admin is in place; activating' }).then(() => 1));
for (const d of ['Emergency', 'Maternity']) await once(`dept.citycare.${d}`, async () => post(ROHAN, `/organizations/${cityCare}/departments`, { name: d }, { allow: [409] }).then(() => 1));
state.mahavirId = mahavirId; state.cityCare = cityCare; state.platform = platform; save();
log('hospitals ok');

// ---- fleet partners (API only: no Fleet Portal yet)
const mk = async (key, name) => once(`org.${key}`, async () => (await post(ROHAN, '/organizations', { name, type: 'FLEET_PARTNER', reason: 'Partner onboarding (local setup)' })).body.id);
const murthiOrg = await mk('murthi', 'Murthi Ambulance Services');
const lifeOrg = await mk('lifeline', 'LifeLine Rescue Nellore');
const coastOrg = await mk('coastal', 'Coastal Care Ambulances');
const addM = async (org, k, role) => once(`mem.${k}`, async () => (await post(ROHAN, `/organizations/${org}/memberships`, { phone: ph(k), roles: [role], reason: 'Partner team member' })).body.id);
const mem = {};
mem.murthi = await addM(murthiOrg, 'murthi', 'FLEET_OWNER');
for (const k of ['imran', 'deepak', 'raviS']) mem[k] = await addM(murthiOrg, k, 'DRIVER_EMT');
mem.farah = await addM(lifeOrg, 'farah', 'FLEET_OWNER');
for (const k of ['suresh', 'kiran']) mem[k] = await addM(lifeOrg, k, 'DRIVER_EMT');
mem.anitha = await addM(coastOrg, 'anitha', 'FLEET_OWNER');
for (const k of Object.keys(mem)) await setName(ph(k), PEOPLE[k][1]);
for (const k of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']) await setName(ph(k), PEOPLE[k][1]);
Object.assign(state, { murthiOrg, lifeOrg, coastOrg, mem }); save();
log('partners and people ok');

// ---- equipment checklist (compliance officer)
const eq = {};
const cat = await get(NPR, '/compliance/catalogue');
for (const [key, name, desc] of [
  ['oxy', 'Oxygen cylinder', 'Portable medical oxygen with regulator'],
  ['str', 'Stretcher', 'Folding patient stretcher with straps'],
  ['fak', 'First-aid kit', 'Sealed kit, contents checked'],
  ['suc', 'Suction unit', 'Portable suction apparatus'],
  ['aed', 'Defibrillator (AED)', 'Automated external defibrillator'],
  ['vent', 'Transport ventilator', 'For advanced life support'],
]) {
  eq[key] = await once(`eq.${key}`, async () => (await post(NPR, '/compliance/equipment-items', { name, description: desc })).body.id);
}
await once('eq.bls', async () => put(NPR, '/compliance/service-categories/BLS/required-equipment', { equipmentItemIds: [eq.oxy, eq.str, eq.fak] }).then(() => 1));
await once('eq.als', async () => put(NPR, '/compliance/service-categories/ALS/required-equipment', { equipmentItemIds: [eq.oxy, eq.str, eq.fak, eq.suc, eq.aed, eq.vent] }).then(() => 1));
state.eq = eq; save();
log('equipment ok');
