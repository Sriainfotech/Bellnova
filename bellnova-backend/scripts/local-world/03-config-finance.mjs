import { get, post, once, state, save, today, log } from './lib.mjs';
const P = (n) => `+9199999${n}`;
const ROHAN = P(20001), SHESHU = P(20002), NPR = P(20003), BHOG = P(20004), SNEHA = P(20005);
const DEMO = 'LOCAL-DEMO (typed by the tester, not signed off by any client)';

// ---- A-09: zones and settings through change requests (Rohan proposes, Sheshu approves)
const propose = (who, body) => post(who, '/config/change-requests', { ...body, signOffReference: body.signOffReference ?? 'LOCAL-DEMO-CR' }).then((r) => r.body.id);
const decide = (who, id, decision, reason) => post(who, `/config/change-requests/${id}/decision`, { decision, reason });
for (const zone of ['Nellore city', 'Nellore rural', 'Krishnapatnam port area', 'Kavali']) {
  await once(`zone.${zone}`, async () => {
    const id = await propose(ROHAN, { target: 'ZONE', action: 'CREATE', payload: { name: zone }, reason: `Service area for the pilot: ${zone}` });
    await decide(SHESHU, id, 'APPROVE', 'Area confirmed against the pilot coverage list');
    return id;
  });
}
await once('setting.timeout', async () => {
  const id = await propose(ROHAN, { target: 'SETTING', action: 'UPDATE', payload: { key: 'OFFER_RESPONSE_TIMEOUT_SECONDS', value: 60 }, reason: 'Local demo value so dispatch can be exercised (same as the environment default)', signOffReference: DEMO });
  await decide(SHESHU, id, 'APPROVE', 'Demo value accepted for local testing');
  return id;
});
await once('setting.weights', async () => {
  const id = await propose(ROHAN, { target: 'SETTING', action: 'UPDATE', payload: { key: 'DISPATCH_RANKING_WEIGHTS', value: { proximity: 1 } }, reason: 'Local demo: rank by distance only', signOffReference: DEMO });
  await decide(SHESHU, id, 'APPROVE', 'Demo value accepted for local testing');
  return id;
});
// one rejected and one still waiting, so the queue shows every state
await once('cr.rejected', async () => {
  const id = await propose(ROHAN, { target: 'ZONE', action: 'CREATE', payload: { name: 'Test zone (typo)' }, reason: 'Proposed by mistake while testing' });
  await decide(SHESHU, id, 'REJECT', 'Not a real service area; proposed by mistake');
  return id;
});
await once('cr.pending', async () => propose(ROHAN, { target: 'ZONE', action: 'CREATE', payload: { name: 'Gudur' }, reason: 'Pilot extension north of Nellore, waiting for a second person to approve' }));
log('config ok');

// ---- A-07: publish the compliance policy as version 1
await once('policy.v', async () => (await post(NPR, '/compliance/policy/versions', { reason: 'First publication: required documents and equipment set up for the Nellore pilot' })).body.version ?? 1);

// ---- A-11: notification templates
const tpl = [
  ['BOOKING_CONFIRMED', 'SMS', 'en', null, 'Your ambulance request {{reference}} is received. We are finding the nearest ambulance.'],
  ['AMBULANCE_ASSIGNED', 'SMS', 'en', null, 'Ambulance {{vehicleRegistration}} is on the way for booking {{reference}}.'],
  ['AMBULANCE_ASSIGNED', 'PUSH', 'en', 'Ambulance assigned', 'Ambulance {{vehicleRegistration}} has accepted your booking {{reference}}.'],
  ['TRIP_COMPLETED', 'IN_APP', 'en', 'Trip completed', 'Your trip {{reference}} is complete. Please rate your experience.'],
  ['INVOICE_ISSUED', 'SMS', 'en', null, 'Invoice {{invoiceNumber}} has been issued for booking {{reference}}.'],
  ['DOCUMENT_EXPIRING', 'SMS', 'en', null, '{{documentType}} for {{subjectLabel}} expires on {{expiryDate}} ({{daysRemaining}} days left). Please renew it.'],
];
for (const [event, channel, language, title, body] of tpl) {
  await once(`tpl.${event}.${channel}.${language}`, async () => {
    const t = (await post(ROHAN, '/admin/notification-templates', { event, channel, language, ...(title ? { title } : {}), body, reason: 'Wording drafted for the local pilot' })).body;
    await post(SHESHU, `/admin/notification-templates/${t.id}/activate`, { reason: 'Wording checked' }, { allow: [403, 409] });
    return t.id;
  });
}
log('policy + templates ok');

// ---- F-02 tariffs (Bhogeshvar prepares, Sneha publishes) and F-03 partner agreements
const base = { waitingFreeMinutes: 10, waitingPerMinutePaise: 200, crewEquipmentChargePaise: 0, nightSurchargePercent: 0, taxPercent: 5, roadFactor: 1.3 };
const plans = [
  { name: 'Patient transport (demo)', serviceCategory: 'PATIENT_TRANSPORT', baseFarePaise: 80000, includedKm: 5, perKmPaise: 1200, categoryMultiplier: 1 },
  { name: 'BLS ambulance (demo)', serviceCategory: 'BLS', baseFarePaise: 120000, includedKm: 5, perKmPaise: 1800, categoryMultiplier: 1 },
  { name: 'ALS ambulance (demo)', serviceCategory: 'ALS', baseFarePaise: 250000, includedKm: 5, perKmPaise: 2500, categoryMultiplier: 1 },
];
for (const p of plans) {
  await once(`tariff.${p.serviceCategory}`, async () => {
    const t = (await post(BHOG, '/finance/tariffs', { ...base, ...p, versionLabel: 'DEMO-V1' })).body;
    await post(BHOG, `/finance/tariffs/${t.id}/submit`, {});
    await post(BHOG, `/finance/tariffs/${t.id}/signoff`, { reference: 'LOCAL-DEMO-TARIFF-V1', effectiveFrom: today() });
    await post(SNEHA, `/finance/tariffs/${t.id}/activate`, undefined);
    return t.id;
  });
}
for (const [org, fee] of [[state.murthiOrg, 10], [state.lifeOrg, 12]]) {
  await once(`agreement.${org}`, async () => post(BHOG, `/finance/partners/${org}/agreements`, { platformFeePercent: fee, platformFeeFixedPaise: 0, settlementCycle: 'WEEKLY', settlementDelayDays: 0, effectiveFrom: today() }).then(() => fee));
}
await once('setting.cancel', async () => {
  const id = await propose(BHOG, { target: 'SETTING', action: 'UPDATE', payload: { key: 'CANCELLATION_FEE_RULE', value: { percentOfEstimateBp: 1000, fixedPaise: 5000, taxPercent: 5 } }, reason: 'Local demo cancellation rule: 10% of the estimate plus a fixed amount', signOffReference: DEMO });
  await decide(SNEHA, id, 'APPROVE', 'Demo rule accepted for local testing');
  return id;
});
log('finance setup ok');
