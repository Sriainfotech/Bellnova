-- Synthetic booking history for the performance gate (Phase 6, P6-10). LOCAL TEST DATABASES ONLY.
--
--   psql -v history_bookings=30000 -f scripts/perf-history.sql <database ending in _test or _perf>
--
-- Adds `history_bookings` fictitious, completed or cancelled bookings spread over the last 90 days, each with the
-- status history, offer, payment, ledger and rating rows the analytics queries read, so the figures are measured on
-- a volume (about 330 bookings a day) rather than on a demo. Every row is marked: booking references start with PH,
-- idempotency keys with perf-history-, payments have provider perf-history. Money values are invented and carry no
-- meaning (nothing is signed off). Nothing is deleted; running it again adds nothing.
--
-- It needs the demo data of `npm run seed:admin-demo` (a fleet partner, a hospital, a vehicle, staff).

\if :{?history_bookings}
\else
  \set history_bookings 30000
\endif

DO $$
BEGIN
  IF current_database() !~ '(_test|_perf)$' THEN
    RAISE EXCEPTION 'Refusing to add synthetic history to database %: its name must end in _test or _perf', current_database();
  END IF;
END $$;

SELECT set_config('perf.n', :'history_bookings', false);

DO $$
DECLARE
  n int := current_setting('perf.n')::int;
  partner uuid; hospital uuid; requester uuid; vehicle uuid; member uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM bookings WHERE idempotency_key LIKE 'perf-history-%') THEN
    RAISE NOTICE 'synthetic history already present: nothing added';
    RETURN;
  END IF;
  SELECT id INTO partner FROM organizations WHERE type = 'FLEET_PARTNER' AND status = 'ACTIVE' ORDER BY created_at LIMIT 1;
  SELECT id INTO hospital FROM organizations WHERE type = 'HOSPITAL' AND status = 'ACTIVE' ORDER BY created_at LIMIT 1;
  SELECT id INTO requester FROM users WHERE phone_e164 = '+919999910001';
  SELECT id INTO vehicle FROM vehicles WHERE organization_id = partner ORDER BY created_at LIMIT 1;
  SELECT id INTO member FROM organization_memberships WHERE organization_id = partner AND status = 'ACTIVE' ORDER BY created_at LIMIT 1;
  IF partner IS NULL OR hospital IS NULL OR requester IS NULL OR vehicle IS NULL OR member IS NULL THEN
    RAISE EXCEPTION 'Run npm run seed:admin-demo first: a fleet partner, hospital, vehicle and staff are needed';
  END IF;

  INSERT INTO bookings (reference, channel, requested_by_user_id, hospital_organization_id, service_category_code,
      pickup_location, pickup_address, destination_location, destination_address, status,
      cancellation_reason_code, assigned_organization_id, assigned_vehicle_id,
      idempotency_key, request_hash, created_at, updated_at)
  SELECT 'PH' || lpad(g::text, 6, '0'),
         CASE WHEN g % 3 = 0 THEN 'HOSPITAL' ELSE 'PATIENT' END,
         requester,
         CASE WHEN g % 3 = 0 THEN hospital END,
         (ARRAY['BLS', 'ALS', 'PATIENT_TRANSPORT'])[1 + g % 3],
         ST_GeogFromText('POINT(78.4867 17.385)'), 'Synthetic pickup',
         ST_GeogFromText('POINT(78.3489 17.44)'), 'Synthetic destination',
         CASE WHEN g % 10 = 0 THEN 'CANCELLED' ELSE 'COMPLETED' END,
         CASE WHEN g % 10 = 0 THEN (SELECT code FROM cancellation_reasons WHERE is_active ORDER BY sort_order LIMIT 1) END,
         CASE WHEN g % 10 = 0 THEN NULL ELSE partner END,
         CASE WHEN g % 10 = 0 THEN NULL ELSE vehicle END,
         'perf-history-' || g, repeat('p', 64),
         ts, ts
    FROM (SELECT g, (date_trunc('day', now()) - ((g % 90) || ' days')::interval)
                     + ((6 * 3600 + (g * 37) % (16 * 3600)) || ' seconds')::interval AS ts
            FROM generate_series(1, n) AS g) s;

  INSERT INTO booking_status_history (booking_id, to_status, occurred_at, metadata)
  SELECT b.id, 'CANCELLED', b.created_at + interval '5 minutes', '{}'::jsonb
    FROM bookings b WHERE b.idempotency_key LIKE 'perf-history-%' AND b.status = 'CANCELLED';
  INSERT INTO booking_status_history (booking_id, to_status, occurred_at, metadata)
  SELECT b.id, h.to_status, b.created_at + h.after, '{}'::jsonb
    FROM bookings b
    CROSS JOIN (VALUES ('ACCEPTED', interval '70 seconds'), ('ARRIVED', interval '12 minutes'),
                       ('COMPLETED', interval '55 minutes')) AS h(to_status, after)
   WHERE b.idempotency_key LIKE 'perf-history-%' AND b.status = 'COMPLETED';

  INSERT INTO dispatch_offers (booking_id, vehicle_id, driver_membership_id, organization_id, status, offered_at, expires_at)
  SELECT b.id, vehicle, member, partner, CASE WHEN b.status = 'COMPLETED' THEN 'ACCEPTED' ELSE 'EXPIRED' END,
         b.created_at + interval '10 seconds', b.created_at + interval '40 seconds'
    FROM bookings b WHERE b.idempotency_key LIKE 'perf-history-%';

  INSERT INTO payments (booking_id, method, provider, provider_reference, amount_paise, status, created_at)
  SELECT b.id, 'GATEWAY', 'perf-history', 'perf-' || b.id, 150000, 'SUCCEEDED', b.created_at + interval '1 hour'
    FROM bookings b WHERE b.idempotency_key LIKE 'perf-history-%' AND b.status = 'COMPLETED';

  INSERT INTO ledger_entries (booking_id, organization_id, account, amount_paise, entry_type, occurred_at)
  SELECT b.id, e.org, e.account, e.amount, 'INVOICE', b.created_at + interval '1 hour'
    FROM bookings b
    CROSS JOIN LATERAL (VALUES (NULL::uuid, 'CUSTOMER_RECEIVABLE', 150000::bigint),
                               (NULL::uuid, 'PLATFORM_REVENUE', 15000::bigint),
                               (partner, 'PARTNER_PAYABLE', 135000::bigint)) AS e(org, account, amount)
   WHERE b.idempotency_key LIKE 'perf-history-%' AND b.status = 'COMPLETED';

  INSERT INTO trip_feedback (booking_id, submitted_by_user_id, rating, created_at)
  SELECT b.id, requester, 3 + (abs(hashtext(b.id::text)) % 3), b.created_at + interval '2 hours'
    FROM bookings b WHERE b.idempotency_key LIKE 'perf-history-%' AND b.status = 'COMPLETED'
     AND abs(hashtext(b.id::text)) % 10 < 7;

  RAISE NOTICE 'added % synthetic bookings over 90 days', n;
END $$;

ANALYZE bookings;
ANALYZE booking_status_history;
ANALYZE dispatch_offers;
ANALYZE payments;
ANALYZE ledger_entries;
