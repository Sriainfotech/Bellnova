import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsObject, IsOptional, IsString, IsUUID, Length } from 'class-validator';

export class AnalyticsQuery {
  @ApiPropertyOptional({ enum: ['7d', '30d', '90d'], default: '30d' })
  @IsOptional()
  @IsIn(['7d', '30d', '90d'])
  range?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'A service zone. Zones have no boundaries yet, so the figures are not narrowed; the response says so (P6-D5).',
  })
  @IsOptional()
  @IsUUID()
  zone?: string;
}

// --- Shared pieces -------------------------------------------------------------------------------

export class AnalyticsKpiResponse {
  @ApiProperty({ example: 'bookings.created' }) key!: string;
  @ApiProperty({ example: 'Bookings' }) label!: string;
  @ApiProperty({ enum: ['count', 'percent', 'seconds', 'paise'] }) unit!: string;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Null when there is nothing to measure.',
  })
  value!: number | null;
  @ApiProperty({ description: 'Plain-language definition: window, IST, median or mean.' })
  definition!: string;
}

export class AnalyticsZoneResponse {
  @ApiProperty({ type: String, nullable: true }) id!: string | null;
  @ApiProperty({ type: String, nullable: true }) name!: string | null;
  @ApiProperty({ description: 'Always false until zones have boundaries (gap G-12).' })
  applied!: boolean;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
}

/** Fields every analytics view starts with. */
export class AnalyticsMeta {
  @ApiProperty({ enum: ['7d', '30d', '90d'] }) range!: string;
  @ApiProperty({ example: '2026-11-07', description: 'First IST day of the range.' }) from!: string;
  @ApiProperty({ example: '2026-12-06', description: 'Last IST day of the range (today).' })
  to!: string;
  @ApiProperty({ example: 'Asia/Kolkata' }) timeZone!: string;
  @ApiProperty() generatedAt!: string;
  @ApiProperty({
    type: [String],
    description:
      'Days that were computed live because they have not been rolled up yet (always includes today).',
  })
  liveDays!: string[];
  @ApiProperty({ type: AnalyticsZoneResponse }) zone!: AnalyticsZoneResponse;
}

export class CountByCodeResponse {
  @ApiProperty() code!: string;
  @ApiProperty() label!: string;
  @ApiProperty() count!: number;
}

export class DayCountResponse {
  @ApiProperty({ example: '2026-12-01' }) day!: string;
  @ApiProperty() bookings!: number;
  @ApiProperty() completed!: number;
}

// --- N-01 ---------------------------------------------------------------------------------------

export class AnalyticsOverviewResponse extends AnalyticsMeta {
  @ApiProperty({ type: [AnalyticsKpiResponse] }) kpis!: AnalyticsKpiResponse[];
  @ApiProperty({ type: [DayCountResponse] }) series!: DayCountResponse[];
  @ApiProperty({ type: [CountByCodeResponse] }) byCategory!: CountByCodeResponse[];
  @ApiProperty({ type: [CountByCodeResponse] }) byChannel!: CountByCodeResponse[];
  @ApiProperty({
    description: 'False when the caller may not read finance: money KPIs are left out.',
  })
  financeIncluded!: boolean;
}

// --- N-02 ---------------------------------------------------------------------------------------

export class AcceptDayResponse {
  @ApiProperty() day!: string;
  @ApiProperty({ type: Number, nullable: true }) medianSecondsToAccept!: number | null;
  @ApiProperty() samples!: number;
}

export class AnalyticsOperationsResponse extends AnalyticsMeta {
  @ApiProperty({ type: [AnalyticsKpiResponse] }) kpis!: AnalyticsKpiResponse[];
  @ApiProperty({ type: [AcceptDayResponse] }) series!: AcceptDayResponse[];
  @ApiProperty({ type: [CountByCodeResponse], description: 'Cancellations by reason.' })
  cancellations!: CountByCodeResponse[];
  @ApiProperty({ type: [CountByCodeResponse], description: 'Offers by outcome.' })
  offers!: CountByCodeResponse[];
}

// --- N-03 ---------------------------------------------------------------------------------------

export class EligibilityCountsResponse {
  @ApiProperty() eligible!: number;
  @ApiProperty() pendingReview!: number;
  @ApiProperty() ineligible!: number;
  @ApiProperty() blocked!: number;
  @ApiProperty() total!: number;
}

export class UtilisationRowResponse {
  @ApiProperty() categoryCode!: string;
  @ApiProperty() categoryName!: string;
  @ApiProperty({ description: 'Eligible right now (a live count).' }) eligibleVehicles!: number;
  @ApiProperty({ description: 'Vehicle-days with at least one completed trip, over the range.' })
  activeVehicleDays!: number;
}

export class PartnerHealthRowResponse {
  @ApiProperty({ format: 'uuid' }) organizationId!: string;
  @ApiProperty() name!: string;
  @ApiProperty() status!: string;
  @ApiProperty() vehicles!: number;
  @ApiProperty() eligibleVehicles!: number;
  @ApiProperty() documentsPending!: number;
}

export class AnalyticsSupplyResponse extends AnalyticsMeta {
  @ApiProperty({ type: [AnalyticsKpiResponse] }) kpis!: AnalyticsKpiResponse[];
  @ApiProperty({ type: EligibilityCountsResponse }) eligibility!: EligibilityCountsResponse;
  @ApiProperty({ type: [UtilisationRowResponse] }) utilisation!: UtilisationRowResponse[];
  @ApiProperty({ type: [PartnerHealthRowResponse] }) partners!: PartnerHealthRowResponse[];
}

// --- N-04 ---------------------------------------------------------------------------------------

export class PartnerPerformanceRowResponse {
  @ApiProperty({ format: 'uuid' }) organizationId!: string;
  @ApiProperty() name!: string;
  @ApiProperty() status!: string;
  @ApiProperty() trips!: number;
  @ApiProperty() offers!: number;
  @ApiProperty({ type: Number, nullable: true }) acceptancePercent!: number | null;
  @ApiProperty({ type: Number, nullable: true }) averageRating!: number | null;
  @ApiProperty() ratingCount!: number;
  @ApiPropertyOptional({
    description:
      'Whole paise owed to the partner right now. Present only for callers who may read finance.',
  })
  payableBalancePaise?: number;
}

export class AnalyticsPartnersResponse extends AnalyticsMeta {
  @ApiProperty({ type: [PartnerPerformanceRowResponse] })
  partners!: PartnerPerformanceRowResponse[];
  @ApiProperty() financeIncluded!: boolean;
}

// --- N-05 ---------------------------------------------------------------------------------------

export class ChannelDayResponse {
  @ApiProperty() day!: string;
  @ApiProperty() patient!: number;
  @ApiProperty() hospital!: number;
}

export class HospitalRowResponse {
  @ApiProperty({ format: 'uuid' }) organizationId!: string;
  @ApiProperty() name!: string;
  @ApiProperty() transfers!: number;
  @ApiProperty({ type: Number, nullable: true }) medianSecondsToArrive!: number | null;
  @ApiProperty() arrivalSamples!: number;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Always null: no on-time target has been signed off (P6-D6).',
  })
  onTimePercent!: number | null;
}

export class AnalyticsChannelsResponse extends AnalyticsMeta {
  @ApiProperty({ type: [ChannelDayResponse] }) series!: ChannelDayResponse[];
  @ApiProperty({ type: [HospitalRowResponse] }) hospitals!: HospitalRowResponse[];
  @ApiProperty() onTimeNote!: string;
}

// --- N-06 ---------------------------------------------------------------------------------------

export class MoneyDayResponse {
  @ApiProperty() day!: string;
  @ApiProperty({ description: 'Whole paise.' }) collectionsPaise!: number;
  @ApiProperty({ description: 'Whole paise.' }) platformRevenuePaise!: number;
  @ApiProperty({ description: 'Whole paise.' }) partnerPayablePaise!: number;
}

export class PaymentMethodRowResponse {
  @ApiProperty({ example: 'GATEWAY' }) method!: string;
  @ApiProperty() label!: string;
  @ApiProperty({ description: 'Whole paise.' }) collectionsPaise!: number;
  @ApiProperty({ type: Number, nullable: true }) sharePercent!: number | null;
}

export class PaymentFailureRowResponse {
  @ApiProperty() method!: string;
  @ApiProperty() label!: string;
  @ApiProperty() attempts!: number;
  @ApiProperty() failed!: number;
  @ApiProperty({ type: Number, nullable: true }) failurePercent!: number | null;
}

export class AnalyticsFinanceResponse extends AnalyticsMeta {
  @ApiProperty({ type: [AnalyticsKpiResponse] }) kpis!: AnalyticsKpiResponse[];
  @ApiProperty({ type: [MoneyDayResponse] }) series!: MoneyDayResponse[];
  @ApiProperty({ type: [PaymentMethodRowResponse] }) methods!: PaymentMethodRowResponse[];
  @ApiProperty({ type: [PaymentFailureRowResponse] }) failures!: PaymentFailureRowResponse[];
}

// --- N-07 ---------------------------------------------------------------------------------------

export class QualityRowResponse {
  @ApiProperty() code!: string;
  @ApiProperty() label!: string;
  @ApiProperty() count!: number;
  @ApiProperty({ description: 'Items of this category that are resolved.' }) resolved!: number;
  @ApiProperty({ type: Number, nullable: true }) medianTurnaroundSeconds!: number | null;
}

export class AnalyticsQualityResponse extends AnalyticsMeta {
  @ApiProperty({ type: [AnalyticsKpiResponse] }) kpis!: AnalyticsKpiResponse[];
  @ApiProperty({ type: [QualityRowResponse] }) complaints!: QualityRowResponse[];
  @ApiProperty({ type: [QualityRowResponse] }) incidents!: QualityRowResponse[];
}

// --- N-08 saved views ---------------------------------------------------------------------------

export class SavedViewFilters {
  @ApiProperty({ enum: ['7d', '30d', '90d'] })
  @IsIn(['7d', '30d', '90d'])
  range!: string;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID()
  zone?: string | null;
}

export class SaveViewRequest {
  @ApiProperty({ example: 'N-02', description: 'The screen the view belongs to.' })
  @IsString()
  @Length(4, 4)
  screenId!: string;

  @ApiProperty({ example: 'Weekly ops review', minLength: 1, maxLength: 80 })
  @IsString()
  @Length(1, 80)
  name!: string;

  @ApiProperty({ type: SavedViewFilters })
  @IsObject()
  filters!: SavedViewFilters;

  @ApiPropertyOptional({
    default: false,
    description: 'Let others who may open the screen see it.',
  })
  @IsOptional()
  @IsBoolean()
  shared?: boolean;
}

export class SavedViewResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'N-02' }) screenId!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: SavedViewFilters }) filters!: SavedViewFilters;
  @ApiProperty() shared!: boolean;
  @ApiProperty({ description: 'True when the caller saved it.' }) mine!: boolean;
  @ApiProperty() createdAt!: string;
}

// --- Access (E6.12) -----------------------------------------------------------------------------

export class AnalyticsViewAccessResponse {
  @ApiProperty({ example: 'operations' }) view!: string;
  @ApiProperty({ example: 'N-02' }) screenId!: string;
  @ApiProperty() title!: string;
  @ApiProperty() allowed!: boolean;
}

export class AnalyticsAccessResponse {
  @ApiProperty({ type: [AnalyticsViewAccessResponse] }) views!: AnalyticsViewAccessResponse[];
  @ApiProperty({ description: 'Whether money figures are included for the caller.' })
  canReadFinance!: boolean;
}
