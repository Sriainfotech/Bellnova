/**
 * Plain-language help for every screen, shown under the title by `ScreenGuide`. It answers four questions a new
 * person asks: what is this page for, who uses it, where does its data come from (and why it may be empty), and
 * what can I do here. It is words only: it changes no behaviour and holds no business value.
 *
 * Keep the sentences short and free of internal terms. When a screen's data is created somewhere that does not
 * exist yet (the Fleet Portal, the Hospital Portal, the mobile apps), say so.
 */
export type ScreenGuideText = {
  /** One sentence, always visible. */
  purpose: string;
  /** Who normally works here. */
  who: string;
  /** Where the rows come from, and why the page can be empty. */
  source: string;
  /** What a person can do. */
  actions: string;
};

const NO_BOOKINGS =
  'Bookings are made by patients and hospitals in their own apps, and dispatchers handle them in the Command Centre. Until bookings exist this page stays empty. That is normal on a new system.';

export const GUIDES: Record<string, ScreenGuideText> = {
  'S-01': {
    purpose: 'Your own account: your name and your two-step sign-in.',
    who: 'Everyone who signs in.',
    source: 'Your name is what you confirmed on first sign-in.',
    actions: 'Change how your name shows. Review or set up two-step verification.',
  },
  'S-03': {
    purpose: 'A list of every screen in the console, with its ID and address.',
    who: 'Anyone who wants to find a page.',
    source: 'Built from the console’s own list of screens. Nothing to create.',
    actions: 'Open any screen your role allows.',
  },
  'A-01': {
    purpose: 'What needs a compliance decision right now.',
    who: 'Compliance & Quality, Super Admin.',
    source:
      'Counts come live from what partners submit: organisations, documents and crew waiting for review. It shows zero until partners have submitted something.',
    actions: 'Open an item that is waiting to review it.',
  },
  'A-02': {
    purpose: 'Every ambulance partner on the platform and how far its approval has got.',
    who: 'Compliance & Quality and Super Admin review partners.',
    source:
      'This page does not create partners. A partner appears when it signs up in the Fleet Portal (not built yet) or when a Super Admin creates it through the API. The Source column says which. It is empty until one exists.',
    actions:
      'Open a partner to read its documents, then approve, send back, reject or suspend it, with a reason.',
  },
  'A-02.2': {
    purpose: 'One partner: its profile, documents, vehicles, crew and the decision on it.',
    who: 'Compliance & Quality and Super Admin.',
    source:
      'The partner submits these details. Every decision is recorded with who made it and why.',
    actions: 'Review documents, then record a decision with a reason.',
  },
  'A-03': {
    purpose: 'Hospitals that can book ambulance transfers.',
    who: 'Super Admin creates and activates hospitals; Compliance & Quality can read them.',
    source:
      'Hospitals are created here with “Add hospital”. A new hospital starts as Setup pending and cannot book until it has an active admin and is activated.',
    actions: 'Add a hospital, open it, add its admin, then activate it with a reason.',
  },
  'A-03.2': {
    purpose: 'One hospital: its status, its admins and its departments.',
    who: 'Super Admin.',
    source:
      'You add the hospital’s first admin here. After that the hospital manages its own people in the Hospital Portal.',
    actions: 'Add a hospital admin. Activate or suspend the hospital, with a reason.',
  },
  'A-04': {
    purpose: 'Every ambulance and whether it is allowed to be offered trips (“eligible”).',
    who: 'Compliance & Quality and Super Admin.',
    source:
      'Vehicles and their documents are registered by the partner, in the Fleet Portal (not built yet; for now through the API). Eligible is worked out live from approved documents and equipment. It does not mean the vehicle is online or free.',
    actions: 'Open a vehicle to see exactly what is blocking it, and to review its documents.',
  },
  'A-04.2': {
    purpose: 'One vehicle: its details, documents, equipment and whether it is eligible.',
    who: 'Compliance & Quality and Super Admin.',
    source: 'Submitted by the partner. The reasons it is blocked are listed in plain words.',
    actions:
      'Verify or reject documents. Approve, send back or suspend the vehicle, with a reason.',
  },
  'A-05': {
    purpose: 'Drivers and ambulance crew of the partners, and whether their papers are verified.',
    who: 'Compliance & Quality and Super Admin.',
    source:
      'A person appears here when a partner adds them as a driver or crew member and uploads their documents. That happens in the Fleet Portal (not built yet; for now through the API). It is empty until a partner has crew.',
    actions: 'Open a person to review their documents and decide.',
  },
  'A-05.2': {
    purpose: 'One crew member: their documents and the decision on them.',
    who: 'Compliance & Quality and Super Admin.',
    source:
      'Documents are uploaded for them by their partner. Numbers on identity papers are hidden until you reveal them, for a short time, with a reason.',
    actions: 'Verify or reject documents. Approve, send back or suspend, with a reason.',
  },
  'A-06': {
    purpose: 'Documents that are about to expire or already have, so renewals are not missed.',
    who: 'Compliance & Quality.',
    source:
      'Worked out from the expiry dates of documents partners have uploaded. A nightly check also sends reminders and marks lapsed documents. It is empty until documents with expiry dates exist.',
    actions: 'See what is due. Run the check now if you do not want to wait for tonight.',
  },
  'A-07': {
    purpose:
      'The rulebook: which documents and equipment a partner, vehicle or crew member must have before they are approved.',
    who: 'Compliance officers who set the rules. Everyone else can read it.',
    source:
      'It starts with built-in defaults. A tick you change applies to new reviews straight away. “Publish” saves the rules as a numbered version with your reason, so you can always say which rules a decision was made under.',
    actions:
      'Tick which documents are required. Add equipment items and choose which vehicle types need them. Publish a version when you are done.',
  },
  'A-08': {
    purpose: 'The people on the Bellnova team, their roles, and what each role may do.',
    who: 'Super Admin manages access; others can look.',
    source:
      'You add people here by mobile number. They sign in with a one-time code sent to their phone (in this test setup nothing is texted). Partner and hospital staff are added inside their own organisation, not here.',
    actions:
      'Add a person with a role. Change roles, suspend or revoke them (a reason is required). Review requests for access.',
  },
  'A-09': {
    purpose:
      'The shared lists the whole platform relies on: service zones, service categories and platform settings.',
    who: 'Super Admin proposes and approves changes; others can read.',
    source:
      'Nothing here is edited directly. Every change is proposed with a reason and a sign-off reference, and a second person approves it. Categories exist from the start; zones start empty.',
    actions:
      'Propose a change on the tab you want. Approve or reject someone else’s proposal under “Change requests”.',
  },
  'A-10': {
    purpose: 'The record of who did what, plus incidents and complaints.',
    who: 'Compliance & Quality and Super Admin.',
    source:
      'Every important action in the console is written here automatically, with the person, their role and the reason. It cannot be edited.',
    actions: 'Search by words or action. Open an entry to see the details.',
  },
  'A-11': {
    purpose: 'The wording of the messages the platform sends (text, push and email).',
    who: 'Super Admin.',
    source:
      'Templates are created and versioned here. Sending to real people needs a provider, which is not connected in this setup, so tests go to you only.',
    actions: 'Write or change a template with a reason. Send a test to yourself.',
  },
  'F-01': {
    purpose: 'Money at a glance: payments, invoices and what is waiting.',
    who: 'Finance and Super Admin.',
    source: `Figures come from payments, invoices and ledger entries. ${NO_BOOKINGS}`,
    actions: 'Open the area that needs attention from the menu.',
  },
  'F-02': {
    purpose: 'How fares are calculated: tariff plans and their versions.',
    who: 'Finance prepares plans; the client signs them off; a second person publishes.',
    source:
      'You create a draft with the rates you enter. Nothing is invented for you. A plan goes Draft, then Waiting for sign-off, then Approved, then Active.',
    actions: 'Create a draft, submit it, record the sign-off reference and date, then publish it.',
  },
  'F-03': {
    purpose: 'Tax, the platform’s share of each fare, and the cancellation rule.',
    who: 'Finance and Super Admin.',
    source:
      'Rates are entered by you and shown as placeholders until a client signs them off. The platform fee is set per partner, so a partner must exist first.',
    actions: 'Set a partner’s platform fee. Propose the cancellation rule.',
  },
  'F-04': {
    purpose: 'Every payment for a booking: paid, failed or refunded.',
    who: 'Finance.',
    source: `A payment is created when a booking is paid. ${NO_BOOKINGS}`,
    actions: 'Open a payment to capture, refund (with a reason) or resend a payment link.',
  },
  'F-04.2': {
    purpose: 'One booking’s payment, fare lines, invoice and refunds.',
    who: 'Finance.',
    source: 'Built from the booking’s own record. Nothing is copied.',
    actions: 'Capture or refund. Every refund needs an amount and a reason.',
  },
  'F-05': {
    purpose: 'Invoices to customers and to hospitals.',
    who: 'Finance.',
    source: `Customer invoices are issued when a payment is captured. Hospital invoices cover trips a hospital takes on credit. ${NO_BOOKINGS}`,
    actions: 'Preview an invoice, resend it, or issue a hospital invoice.',
  },
  'F-06': {
    purpose: 'The book of accounts. Entries are only ever added, never changed.',
    who: 'Finance and Super Admin.',
    source:
      'Payments, refunds and settlements post entries automatically. A correction is a new balanced entry, approved by a second person when two-person approval is on.',
    actions: 'Search entries. Propose an adjustment with a reason.',
  },
  'F-07': {
    purpose: 'Paying partners their share for a period.',
    who: 'Finance prepares; a second person approves.',
    source:
      'You open a cycle with dates you choose. The system works out each partner’s batch from completed, paid bookings. It is empty until you open a cycle, and a cycle needs paid bookings to have anything in it.',
    actions:
      'Open a cycle, calculate, approve, then mark as paid. The bank here is a labelled mock.',
  },
  'F-08': {
    purpose: 'Matching the payment gateway’s settlement file against our own records.',
    who: 'Finance.',
    source:
      'You upload the gateway’s file. Anything that does not match becomes an exception to resolve.',
    actions: 'Import a file. Resolve each exception with an action and a reason.',
  },
  'F-09': {
    purpose: 'Finance reports you can read on screen or download as a file.',
    who: 'Finance and Super Admin.',
    source: 'Worked out from the ledger, payments and settlements for the dates you pick.',
    actions: 'Choose a report and period, show it, download the CSV.',
  },
  'N-01': {
    purpose: 'The headline numbers for the period: trips, completion, response time and partners.',
    who: 'Super Admin, Compliance & Quality, Finance.',
    source: `Summarised from bookings each night, with today worked out live. ${NO_BOOKINGS}`,
    actions: 'Change the period, download a CSV, or save the view.',
  },
  'N-02': {
    purpose: 'How operations are running: trip volumes, timing and outcomes.',
    who: 'Super Admin, Compliance & Quality.',
    source: `Summarised from bookings. ${NO_BOOKINGS}`,
    actions: 'Change the period, download a CSV, or save the view.',
  },
  'N-03': {
    purpose: 'Supply and fleet: how many vehicles are eligible and how they are used.',
    who: 'Super Admin, Compliance & Quality.',
    source:
      'Eligible counts are live, from approved documents and equipment. They stay at zero until partners have vehicles that are approved.',
    actions: 'Change the period, download a CSV, or save the view.',
  },
  'N-04': {
    purpose: 'How each partner performs: trips, acceptance and ratings.',
    who: 'Super Admin, Compliance & Quality, Finance.',
    source: `Summarised from bookings and offers. ${NO_BOOKINGS}`,
    actions: 'Compare partners. Download a CSV or save the view.',
  },
  'N-05': {
    purpose: 'Which channels and hospitals bring in trips.',
    who: 'Super Admin.',
    source: `Summarised from bookings. ${NO_BOOKINGS}`,
    actions: 'Change the period, download a CSV, or save the view.',
  },
  'N-06': {
    purpose: 'Revenue, platform share and partner payables over the period.',
    who: 'Super Admin and Finance.',
    source:
      'From payments and the ledger. Amounts use placeholder rates until a client signs them off, so they are not for filing.',
    actions: 'Change the period, download a CSV, or save the view.',
  },
  'N-07': {
    purpose: 'Quality: ratings, complaints and incidents.',
    who: 'Super Admin, Compliance & Quality.',
    source: 'From ratings, complaints and incidents. Complaint text is never shown here.',
    actions: 'Change the period, download a CSV, or save the view.',
  },
  'N-08': {
    purpose: 'Views you saved, and CSV downloads of any analytics screen.',
    who: 'Super Admin, Compliance & Quality, Finance.',
    source:
      'Saved views are the ones you chose to keep. Every download is recorded in the audit log.',
    actions: 'Open a saved view. Download a CSV for a period.',
  },
};
