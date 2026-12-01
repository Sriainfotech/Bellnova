import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { AppConfigService } from '../../config/config.helpers';
import { REASSIGNABLE, type BookingStatus } from './booking-rules';
import { BookingsService } from './bookings.service';
import { DispatchService } from './dispatch.service';

export const RANKING_RULE =
  'Nearest eligible ambulance first; ties are broken by vehicle id. Only ambulances that are available, ' +
  'have a recent location, match the requested service category, are within the search radius, have no open ' +
  'offer, have not already declined this booking and pass the compliance check are ranked.';

/** How many of the nearest eligible ambulances the ranking considers (dispatch.service rankCandidates). */
const RANKING_WINDOW = 25;

export type DispatchAction = 'OFFER' | 'OVERRIDE' | 'REASSIGN';

interface VehicleRow {
  vehicle_id: string;
  registration_number: string;
  service_category_code: string;
  organization_id: string;
  organization_name: string;
  availability: string;
  lat: number | null;
  lng: number | null;
  last_location_at: Date | null;
  gps_age_seconds: number | null;
  gps_stale: boolean;
  distance_m: number | null;
  has_open_offer: boolean;
  prior_offer_status: string | null;
  required_category: string;
}

/**
 * The dispatch console's view of one booking (Milestone 7c): EVERY ambulance currently on shift, ranked
 * or excluded, with the backend's reasons. The ranking itself is DispatchService.rankCandidates, the same
 * code that dispatches automatically; this service only explains the vehicles it left out. The web app
 * shows these answers and decides nothing (ADR-001).
 */
@Injectable()
export class CandidateReportService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly bookings: BookingsService,
    private readonly dispatch: DispatchService,
    @Inject(ConfigService) private readonly config: AppConfigService,
  ) {}

  async report(bookingId: string) {
    const booking = await this.bookings.getOr404(bookingId);
    const staleSeconds = this.config.get('DISPATCH_LOCATION_STALE_SECONDS', { infer: true });
    const radiusKm = this.config.get('DISPATCH_MAX_RADIUS_KM', { infer: true });

    const [rows, ranked, [{ now }]] = await Promise.all([
      this.dataSource.query<VehicleRow[]>(
        `SELECT va.vehicle_id, v.registration_number, v.service_category_code, va.organization_id,
                o.name AS organization_name, va.status AS availability,
                ST_Y(va.last_location::geometry) AS lat, ST_X(va.last_location::geometry) AS lng,
                va.last_location_at,
                CASE WHEN va.last_location_at IS NULL THEN NULL
                     ELSE extract(epoch FROM (now() - va.last_location_at))::int END AS gps_age_seconds,
                (va.last_location_at IS NULL OR va.last_location_at < now() - make_interval(secs => $2)) AS gps_stale,
                CASE WHEN va.last_location IS NULL THEN NULL
                     ELSE round(ST_Distance(va.last_location, b.pickup_location))::int END AS distance_m,
                EXISTS (SELECT 1 FROM dispatch_offers x WHERE x.vehicle_id = va.vehicle_id AND x.status = 'OFFERED') AS has_open_offer,
                (SELECT x.status FROM dispatch_offers x
                  WHERE x.booking_id = b.id AND x.vehicle_id = va.vehicle_id
                  ORDER BY x.offered_at DESC LIMIT 1) AS prior_offer_status,
                b.service_category_code AS required_category
           FROM vehicle_availability va
           JOIN vehicles v ON v.id = va.vehicle_id
           JOIN organizations o ON o.id = va.organization_id
           JOIN bookings b ON b.id = $1
          WHERE va.status IN ('ONLINE', 'BUSY')
          ORDER BY distance_m NULLS LAST, va.vehicle_id
          LIMIT 150`,
        [bookingId, staleSeconds],
      ),
      this.dispatch.rankCandidates(this.dataSource.manager, bookingId, {
        includeExpired: true,
        includeIneligible: true,
      }),
      this.dataSource.query<{ now: Date }[]>('SELECT now() AS now'),
    ]);

    const rankedById = new Map(ranked.map((c) => [c.vehicleId, c]));
    const best = ranked.find((c) => c.rank === 1);
    const radiusM = radiusKm * 1000;

    const candidates = rows.map((r) => {
      const candidate = rankedById.get(r.vehicle_id);
      const reasons: string[] = [];
      if (candidate) {
        // Passed the hard filters: only the compliance check can still exclude it.
        reasons.push(...candidate.eligibility.blockingReasons);
      } else {
        if (r.availability === 'BUSY') reasons.push('On another trip');
        if (r.service_category_code !== r.required_category) {
          reasons.push(
            `Service category ${r.service_category_code} does not match the requested ${r.required_category}`,
          );
        }
        if (r.last_location_at === null) reasons.push('No location has been reported');
        else if (r.gps_stale) {
          reasons.push(`Location is out of date (older than ${staleSeconds} seconds)`);
        }
        if (r.distance_m !== null && r.distance_m > radiusM) {
          reasons.push(`Outside the ${radiusKm} km search radius`);
        }
        if (r.has_open_offer) reasons.push('Has an open offer for a booking');
        if (r.prior_offer_status === 'DECLINED') reasons.push('Already declined this booking');
        if (r.prior_offer_status === 'ACCEPTED') reasons.push('Already accepted this booking');
        if (r.prior_offer_status === 'WITHDRAWN')
          reasons.push('An offer for this booking was withdrawn');
        if (reasons.length === 0) {
          reasons.push(`Not among the ${RANKING_WINDOW} nearest candidates considered`);
        }
      }
      const rank = candidate?.rank ?? null;
      return {
        vehicleId: r.vehicle_id,
        registrationNumber: r.registration_number,
        serviceCategory: r.service_category_code,
        organizationId: r.organization_id,
        organizationName: r.organization_name,
        availability: r.availability,
        latitude: r.lat === null ? null : Number(r.lat),
        longitude: r.lng === null ? null : Number(r.lng),
        lastLocationAt: r.last_location_at ? new Date(r.last_location_at).toISOString() : null,
        gpsAgeSeconds: r.gps_age_seconds,
        gpsStale: r.gps_stale,
        distanceM: r.distance_m,
        eligible: rank !== null,
        rank,
        exclusionReasons: reasons,
        eligibleAhead: rank === null ? null : rank - 1,
        metresBehindBest:
          rank === null || r.distance_m === null
            ? null
            : Math.max(0, r.distance_m - (best?.distanceM ?? r.distance_m)),
      };
    });

    // Ranked first (by rank), then the rest nearest first.
    candidates.sort((a, b) => {
      if (a.rank !== null && b.rank !== null) return a.rank - b.rank;
      if (a.rank !== null) return -1;
      if (b.rank !== null) return 1;
      return (a.distanceM ?? Number.MAX_SAFE_INTEGER) - (b.distanceM ?? Number.MAX_SAFE_INTEGER);
    });

    return {
      generatedAt: new Date(now).toISOString(),
      booking: {
        id: booking.id,
        reference: booking.reference,
        status: booking.status,
        displayStatus: this.bookings.safeSummary(booking).displayStatus,
        serviceCategory: booking.serviceCategoryCode,
        pickup: this.bookings.safeSummary(booking).pickup,
      },
      rankingRule: RANKING_RULE,
      searchRadiusKm: radiusKm,
      locationStaleSeconds: staleSeconds,
      availableActions: availableActions(booking.status),
      candidates,
    };
  }
}

/** Which dispatcher actions the booking's CURRENT state allows (permission is checked separately). */
export function availableActions(status: BookingStatus): DispatchAction[] {
  const actions: DispatchAction[] = [];
  if (status === 'SEARCHING') actions.push('OFFER');
  if (status === 'SEARCHING' || status === 'OFFERED') actions.push('OVERRIDE');
  if (REASSIGNABLE.includes(status)) actions.push('REASSIGN');
  return actions;
}
