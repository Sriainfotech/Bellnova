# Local onboarding walkthrough (example flow)

For Rohan, who will onboard the people and set up the platform by hand on a clean local database. Everything here is
fictitious: names, organisations and the `+919999…` numbers are inventions for local testing. No real SMS is sent.

## 0. Where things are

| What | Address |
| --- | --- |
| Admin and Finance console | http://localhost:3003 (this is the app for everything below) |
| Command Centre (dispatch) | http://localhost:3002 (used in the next phase) |
| Backend API | http://localhost:3000 (health: `/api/health/ready`) |
| Sign-in code for every number | `246810` (development provider; nothing is texted) |

**Sign in:** open the console, enter the mobile number, then the code `246810`. The first time a person signs in, the
console asks for their display name.

Backend settings used for this session (set in the shell, **`.env` was not edited**): `MAKER_CHECKER_ENABLED=true` (a
second person must approve money and configuration changes), `MFA_ENFORCED=false` (no authenticator app yet),
`PAYOUT_PROVIDER=test` (a labelled mock bank), one-time-code limits raised to 50 an hour with no cooldown.

If you restart the backend yourself, use these settings (PowerShell, from `bellnova-backend`):

```powershell
$env:DEV_OTP_CODE='246810'; $env:OTP_LENGTH='6'; $env:MAKER_CHECKER_ENABLED='true'
$env:PAYOUT_PROVIDER='test'; $env:OTP_MAX_REQUESTS_PER_HOUR='50'; $env:OTP_RESEND_COOLDOWN_SECONDS='0'
node dist/main.js
```

Your `.env` has `DEV_OTP_CODE` set to a two-character value, which the backend refuses (it must be digits and as long as
`OTP_LENGTH`, 6). Set it to a six-digit number there if you want to start the backend without the lines above.

## 1. The cast

> **Update:** this local database has since been filled through the API by `bellnova-backend/scripts/local-world`
> with the people in section 5. Where a name below differs from section 5, section 5 is what exists. The plan in
> sections 1 to 4 is still the order in which to explore the screens.

One person, one mobile number. A person can belong to more than one organisation, but keep it simple: one role each.

**Bellnova platform team** (add these in A-08 Users & access)

| Name | Role | Mobile | Why this person exists |
| --- | --- | --- | --- |
| **Rohan** | Super Admin | +919999920001 | **Already created.** Runs the platform. |
| Priya Nair | Super Admin | +919999920002 | The second person for approvals (maker-checker). |
| Kavya Reddy | Compliance & Quality | +919999920003 | Reviews partners, vehicles, crew and documents. |
| Arjun Mehta | Finance | +919999920004 | Prepares tariffs, ledger adjustments, settlements. |
| Sneha Kulkarni | Finance | +919999920005 | The finance checker: approves what Arjun prepares. |
| Vikram Singh | Dispatcher | +919999920006 | Dispatch (next phase, Command Centre). |
| Anita Das | Shift Supervisor | +919999920007 | Supervises dispatch (next phase). |

**Fleet partners** (no console screen creates these: through the API, see section 3)

| Organisation | Person | Role | Mobile |
| --- | --- | --- | --- |
| Sunrise Ambulance Services | Ramesh Kumar | Fleet Owner | +919999930001 |
| Sunrise Ambulance Services | Imran Sheikh | Driver / EMT | +919999930002 |
| Sunrise Ambulance Services | Deepak Yadav | Driver / EMT | +919999930003 |
| LifeLine Rescue | Farah Khan | Fleet Owner | +919999930011 |
| LifeLine Rescue | Suresh Babu | Driver / EMT | +919999930012 |

**Hospitals** (create in A-03 and add the admins there, then activate; the desk agent goes through the API)

| Organisation | Person | Role | Mobile |
| --- | --- | --- | --- |
| City Care Hospital | Dr. Nisha Verma | Hospital Admin | +919999940001 |
| City Care Hospital | Rahul Jain | Hospital Desk Agent | +919999940002 |
| Riverside Medical Centre | Dr. Sameer Joshi | Hospital Admin | +919999940011 |

## 2. Order of work, screen by screen

Do these in order; each step needs the one before it.

| Step | Who signs in | Screen | What to do | What to check |
| --- | --- | --- | --- | --- |
| 1 | Rohan | Welcome, then S-01 `/account/security` | Enter the name "Rohan". | The name shows in the header. |
| 2 | Rohan | A-08 `/admin/access` | Add Priya as **Super Admin**. | She appears as Active. |
| 3 | Rohan | A-08 | Add Kavya (Compliance & Quality), Arjun and Sneha (Finance), Vikram (Dispatcher), Anita (Shift Supervisor). | Each one signs in with `246810`, sees only the screens their role allows, and a refused screen shows the Access denied page (AU-12) with a request-access button. |
| 4 | (API, see section 3) | A-02 `/admin/partners` | **No screen creates a partner organisation or adds its people.** Rohan creates Sunrise Ambulance Services and LifeLine Rescue, and their owners and drivers, through the API (a reason is required for the organisation). Ask me to do it. | Then A-02 lists both partners with no compliance approval, and the drivers appear in A-05 Driver & crew compliance. |
| 5 | Rohan | A-03 `/admin/hospitals` | Use **Add hospital** to create City Care Hospital and Riverside Medical Centre. They start as **Setup pending**. Open each (A-03.2) and use **Add hospital admin** for Dr. Nisha and Dr. Sameer, then **activate**. | Activation is refused until the hospital has an active Hospital Admin. Try it once before adding the admin. Rahul (desk agent) has no screen: he is added through the API. |
| 6 | Rohan, then Priya | A-09 `/admin/configuration` | Look at zones, categories and settings. Propose one change (a reason and a sign-off reference are required); sign in as Priya and approve it. | Rohan cannot approve his own proposal (403). Settings nobody has signed off show as placeholders and are not in effect. |
| 7 | Kavya | A-07 `/admin/policy` | Read the compliance rules. Publish a version (a reason is required) only if you want to test it. | A numbered version appears. |
| 8 | Arjun, then Sneha | F-02 `/finance/tariffs` | Arjun creates a **draft** tariff with values **you choose** and submits it; record a sign-off reference and effective date; Sneha activates it. | The publisher cannot be the creator. These values are demo values you typed, not signed off by any client. |
| 9 | Arjun | F-03 `/finance/tax-and-fees` | Set a partner agreement (platform fee, settlement cycle) for Sunrise. | Same rule: your own demo numbers, labelled as placeholders. |
| 10 | Rohan | A-10 `/admin/audit` | Search the audit log. | Every step above shows the person, their role and the reason. |
| 11 | Rohan | A-01 `/admin`, N-01 `/analytics` | Look at the dashboards. | They are nearly empty: there are no bookings yet. That is correct. |

## 3. What cannot be done by clicking yet

The console can create **people on the platform team** (A-08) and **hospitals and their admins** (A-03). Everything on the
partner side belongs to the **Fleet Portal**, which is a separate product and is not built. The console only **reviews**
that data. These actions exist only as API calls:

- creating a fleet-partner organisation and adding its owner and drivers (Rohan, as Super Admin, does this);
- adding a hospital desk agent (the hospital screen only adds admins);
- the partner profile of an organisation, registering a vehicle and its equipment checklist;
- adding compliance documents and uploading their evidence files (PDF, JPEG, PNG);
- submitting a partner, a vehicle or a crew member for review;
- a driver going online with an eligible vehicle.

Until then the console screens A-04 Vehicle compliance, A-05 crew, A-06 expiry and the eligibility figures in Analytics
will be empty. If you want the partners, their people and their vehicles filled as part of this example, ask me to make
those calls through the API (organisations and people **as Rohan**; profiles, vehicles and documents **as Ramesh and
Farah**). The review itself (Kavya approving or returning, with a reason) can then be done by you in A-04 and
A-05. Bookings, payments, invoices and settlements need bookings, which belong to the next phase.

## 4. Things to know while you test

- **A sign-in code is only typed, never sent.** Any number you add can sign in with `246810`.
- **Limits:** one-time-code requests are limited per number (raised to 50 an hour for this session).
- **Reasons:** creating an organisation, changing roles, suspending and approving all ask for a reason, and the API
  refuses without one.
- **Maker-checker is on**, so keep Priya (Super Admin) and Sneha (Finance) available for approvals.
- **A safety copy** of the database as it was before the wipe is in
  `C:\Users\darla\AppData\Local\Temp\claude\s\151023091069\scratchpad\bellnova-before-wipe.dump` (PostgreSQL custom
  format, about 950 KB). It holds the old demo data only. Delete it when you no longer want it.
- **Files in the object store** (documents uploaded before the wipe) were not deleted; nothing refers to them any more.

## 5. What is loaded now (all numbers `+9199999…`, code `246810`)

| Person | Role / organisation | Mobile |
| --- | --- | --- |
| Rohan | Super Admin, Bellnova Operations | +919999920001 |
| Sheshu | Super Admin (second approver) | +919999920002 |
| Nellore Pedha Reddy | Compliance & Quality | +919999920003 |
| Bhogeshvar Rao | Finance (prepares) | +919999920004 |
| Sneha Kulkarni | Finance (checks and approves) | +919999920005 |
| Gajala | Dispatcher | +919999920006 |
| Venky | Shift Supervisor | +919999920007 |
| Dr. Nisha Verma, Dr. Sameer Joshi, Rahul Jain (desk) | mahavir hospital | +919999940001, 940011, 940002 |
| Dr. Anand Rao, Meena Kumari (desk) | Nellore City Care Hospital | +919999940021, 940022 |
| Mecdonald Murthi (owner); Imran Sheikh, Deepak Yadav, Ravi Shankar (crew) | Murthi Ambulance Services | +919999930001; 930002, 930003, 930004 |
| Farah Khan (owner); Suresh Babu, Kiran Reddy (crew) | LifeLine Rescue Nellore | +919999930011; 930012, 930013 |
| Anitha Rao (owner) | Coastal Care Ambulances | +919999930021 |
| Lakshmi Devi, Ravi Teja, Anil Kumar, Padmavathi, Srinivas Reddy, Haritha | Patients | +919999950001 to 950006 |

Sneha is the Finance account you created without a name; the script gave it the name Sneha Kulkarni.

The data was created by those people through the API, in the same order the product expects: partners, vehicles,
documents with evidence files, submissions, reviews; zones, settings and a policy version through change requests;
tariffs and fee agreements with a second person approving; then 12 bookings (8 completed, 1 cancelled, 1 nobody could
serve, 1 on the way, 1 in progress), payments (card, cash, failed, awaiting capture), a partial refund, hospital
invoices, ledger corrections, a settlement cycle paid through the mock bank, a gateway file with three exceptions,
ratings, complaints and incidents. Fees, tariffs and rules are demo values with the reference `LOCAL-DEMO-*`.

States left on purpose so every screen has something to show: one vehicle waiting for review, one crew member returned
for more documents, one partner with a draft vehicle, one early insurance renewal waiting, one zone proposal waiting for a
second person, one ledger adjustment waiting, one unpaid hospital invoice, one open gateway exception, one critical
incident nobody has acknowledged, one complaint nobody has claimed.

Analytics shows only today, because every booking was made today. Past days stay empty until the system has run for
more than one day (nothing was back-dated).
