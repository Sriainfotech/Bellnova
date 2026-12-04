import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { PageQuery } from '../../iam/iam.dto';
import { ELIGIBILITY_STATUSES, REASON_CODES } from '../compliance-rules';
import { COMPLIANCE_STATUSES } from '../fleet.entities';

const SUBJECTS = ['PARTNER', 'VEHICLE', 'CREW'];
const DECISIONS = ['APPROVE', 'RETURN', 'REJECT', 'SUSPEND', 'REINSTATE'];
const STAGES = [
  'DRAFT',
  'CORRECTIONS',
  'SUBMITTED',
  'UNDER_REVIEW',
  'APPROVED',
  'REJECTED',
  'SUSPENDED',
  'EXPIRED',
];

// --- Queries ---------------------------------------------------------------------

export class ComplianceListQuery extends PageQuery {
  @ApiPropertyOptional({ enum: COMPLIANCE_STATUSES })
  @IsOptional()
  @IsIn(COMPLIANCE_STATUSES)
  status?: (typeof COMPLIANCE_STATUSES)[number];

  @ApiPropertyOptional({ description: 'Organisation, vehicle registration or person name' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  q?: string;
}

export class VehicleListQuery extends PageQuery {
  @ApiPropertyOptional({ enum: ELIGIBILITY_STATUSES })
  @IsOptional()
  @IsIn(ELIGIBILITY_STATUSES)
  eligibility?: (typeof ELIGIBILITY_STATUSES)[number];

  @ApiPropertyOptional({ description: 'Registration number or organisation name' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  q?: string;
}

export class PublishPolicyDto {
  @ApiProperty({ description: 'Why the requirements changed. Recorded with the version.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

// --- Shared pieces ---------------------------------------------------------------

export class EligibilityReason {
  @ApiProperty({ enum: REASON_CODES }) code!: string;
  @ApiProperty({ enum: SUBJECTS }) subject!: string;
  @ApiPropertyOptional() documentTypeCode?: string;
  @ApiPropertyOptional() equipmentItemId?: string;
}

/** Eligibility API body (contract C-1). Says nothing about availability. */
export class EligibilityResponse {
  @ApiProperty() vehicleId!: string;
  @ApiProperty({ enum: ELIGIBILITY_STATUSES }) status!: string;
  @ApiProperty({ type: [EligibilityReason] }) reasons!: EligibilityReason[];
  @ApiProperty() computedAt!: string;
}

export class EvidenceFile {
  @ApiProperty() id!: string;
  @ApiProperty() contentType!: string;
  @ApiProperty() sizeBytes!: number;
  @ApiProperty() sha256!: string;
  @ApiProperty() uploadedAt!: string;
}

export class ConsoleDocument {
  @ApiProperty() id!: string;
  @ApiProperty() organizationId!: string;
  @ApiProperty({ enum: SUBJECTS }) subjectType!: string;
  @ApiProperty() subjectId!: string;
  @ApiProperty() documentType!: string;
  @ApiProperty({ description: 'Masked (••••1234) for sensitive types unless revealed' })
  documentNumber!: string;
  @ApiProperty() isSensitive!: boolean;
  @ApiProperty() isMasked!: boolean;
  @ApiProperty({ nullable: true, type: String }) issuingAuthority!: string | null;
  @ApiProperty({ nullable: true, type: String }) issueDate!: string | null;
  @ApiProperty({ nullable: true, type: String }) expiryDate!: string | null;
  @ApiProperty({ enum: ['PENDING', 'VERIFIED', 'REJECTED'] }) verificationStatus!: string;
  @ApiProperty({ nullable: true, type: String }) verifiedByUserId!: string | null;
  @ApiProperty({ nullable: true, type: String }) verifiedAt!: string | null;
  @ApiProperty({ nullable: true, type: String }) rejectionReason!: string | null;
  @ApiProperty({ type: [EvidenceFile] }) files!: EvidenceFile[];
  @ApiProperty() createdAt!: string;
}

export class ReviewState {
  @ApiProperty({ enum: COMPLIANCE_STATUSES }) status!: string;
  @ApiProperty({
    enum: DECISIONS,
    isArray: true,
    description:
      'Decisions the server will accept now. APPROVE is listed only when nothing blocks it.',
  })
  allowedDecisions!: string[];
  @ApiProperty({ type: [String], description: 'Why APPROVE is not offered' })
  approvalBlockers!: string[];
  @ApiProperty({ description: 'The caller belongs to this organisation, so cannot review it' })
  conflictOfInterest!: boolean;
}

// --- Summary (E2.01) -------------------------------------------------------------

export class AdminSummaryResponse {
  @ApiPropertyOptional({ description: 'Present only with platform.compliance.review' })
  orgsToReview?: number;
  @ApiPropertyOptional({ description: 'Present only with platform.compliance.review' })
  documentsPending?: number;
  @ApiPropertyOptional({ description: 'Present only with platform.compliance.review' })
  crewPending?: number;
  @ApiPropertyOptional({ description: 'Present only with platform.fleet.read' })
  expiringWithin30?: number;
  @ApiPropertyOptional({ description: 'Present only with platform.fleet.read' })
  ineligibleOrBlocked?: number;
}

// --- Partners (E2.03, E2.04) -----------------------------------------------------

export class PartnerListItem {
  @ApiProperty() organizationId!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: String }) operatingCity!: string | null;
  @ApiProperty({ enum: COMPLIANCE_STATUSES }) status!: string;
  @ApiProperty({
    enum: STAGES,
    description: 'Status plus "review started" (UNDER_REVIEW) and "returned" (CORRECTIONS)',
  })
  stage!: string;
  @ApiProperty({ enum: ['FLEET_PORTAL', 'ADMIN'] }) onboardingSource!: string;
  @ApiProperty({ nullable: true, type: String }) submittedAt!: string | null;
  @ApiProperty() vehicleCount!: number;
  @ApiProperty() crewCount!: number;
  @ApiProperty() documentsPending!: number;
}

export class PartnerListPage {
  @ApiProperty({ type: [PartnerListItem] }) items!: PartnerListItem[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}

export class PartnerProfileSummary {
  @ApiProperty() legalName!: string;
  @ApiProperty() registeredAddress!: string;
  @ApiProperty() operatingCity!: string;
  @ApiProperty({ nullable: true, type: String }) statusReason!: string | null;
  @ApiProperty({ nullable: true, type: String }) reviewStartedAt!: string | null;
  @ApiProperty({ nullable: true, type: String }) reviewStartedByUserId!: string | null;
  @ApiProperty({ enum: ['FLEET_PORTAL', 'ADMIN'] }) onboardingSource!: string;
  @ApiProperty() updatedAt!: string;
}

export class PartnerVehicleSummary {
  @ApiProperty() vehicleId!: string;
  @ApiProperty() registrationNumber!: string;
  @ApiProperty() serviceCategory!: string;
  @ApiProperty({ enum: COMPLIANCE_STATUSES }) complianceStatus!: string;
  @ApiProperty({ enum: ELIGIBILITY_STATUSES }) eligibility!: string;
}

export class HistoryEntry {
  @ApiProperty() at!: string;
  @ApiProperty() action!: string;
  @ApiProperty({ nullable: true, type: String }) actorUserId!: string | null;
  @ApiProperty({ nullable: true, type: String }) reason!: string | null;
  @ApiProperty({ nullable: true, type: String }) from!: string | null;
  @ApiProperty({ nullable: true, type: String }) to!: string | null;
}

export class PartnerDetailResponse {
  @ApiProperty() organizationId!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ description: 'Organisation status (ACTIVE or SUSPENDED), not compliance' })
  organizationStatus!: string;
  @ApiProperty({ enum: STAGES }) stage!: string;
  @ApiProperty({ type: PartnerProfileSummary, nullable: true })
  profile!: PartnerProfileSummary | null;
  @ApiProperty({ type: ReviewState, nullable: true }) review!: ReviewState | null;
  @ApiProperty({ description: 'A reviewer may mark "review started" now' })
  canStartReview!: boolean;
  @ApiProperty({ type: [ConsoleDocument] }) documents!: ConsoleDocument[];
  @ApiProperty({ type: [PartnerVehicleSummary] }) vehicles!: PartnerVehicleSummary[];
  @ApiProperty({ type: [HistoryEntry] }) history!: HistoryEntry[];
}

export class ReviewStartedResponse {
  @ApiProperty() reviewStartedAt!: string;
  @ApiProperty() reviewStartedByUserId!: string;
}

// --- Vehicles (E2.11, E2.12) -----------------------------------------------------

export class VehicleListItem {
  @ApiProperty() vehicleId!: string;
  @ApiProperty() organizationId!: string;
  @ApiProperty() organizationName!: string;
  @ApiProperty() registrationNumber!: string;
  @ApiProperty() serviceCategory!: string;
  @ApiProperty({ enum: COMPLIANCE_STATUSES }) complianceStatus!: string;
  @ApiProperty({ enum: ELIGIBILITY_STATUSES }) eligibility!: string;
  @ApiProperty({ description: 'Required document types for vehicles' }) documentsRequired!: number;
  @ApiProperty({ description: 'Required types covered by a verified, unexpired document' })
  documentsVerified!: number;
  @ApiProperty({ description: 'Documents of this vehicle waiting for a reviewer' })
  documentsPending!: number;
}

export class VehicleListPage {
  @ApiProperty({ type: [VehicleListItem] }) items!: VehicleListItem[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}

export class VehicleSummary {
  @ApiProperty() vehicleId!: string;
  @ApiProperty() organizationId!: string;
  @ApiProperty() organizationName!: string;
  @ApiProperty() registrationNumber!: string;
  @ApiProperty() serviceCategory!: string;
  @ApiProperty({ nullable: true, type: String }) make!: string | null;
  @ApiProperty({ nullable: true, type: String }) model!: string | null;
  @ApiProperty({ nullable: true, type: Number }) manufactureYear!: number | null;
  @ApiProperty({ enum: COMPLIANCE_STATUSES }) complianceStatus!: string;
  @ApiProperty({ nullable: true, type: String }) statusReason!: string | null;
}

export class EquipmentLine {
  @ApiProperty() equipmentItemId!: string;
  @ApiProperty() name!: string;
  @ApiProperty() isPresent!: boolean;
}

export class CrewSummaryLine {
  @ApiProperty() membershipId!: string;
  @ApiProperty({ nullable: true, type: String }) displayName!: string | null;
  @ApiProperty({ enum: COMPLIANCE_STATUSES }) complianceStatus!: string;
}

export class VehicleDetailResponse {
  @ApiProperty({ type: VehicleSummary }) vehicle!: VehicleSummary;
  @ApiProperty({ type: [ConsoleDocument] }) documents!: ConsoleDocument[];
  @ApiProperty({ type: [EquipmentLine], description: 'Equipment required for the category' })
  equipment!: EquipmentLine[];
  @ApiProperty({ type: [CrewSummaryLine], description: 'Crew of the partner (read-only)' })
  crew!: CrewSummaryLine[];
  @ApiProperty({ type: EligibilityResponse }) eligibility!: EligibilityResponse;
  @ApiProperty({ type: ReviewState }) review!: ReviewState;
  @ApiProperty({ type: [HistoryEntry] }) history!: HistoryEntry[];
}

// --- Crew (E2.15, E2.16) ---------------------------------------------------------

export class CrewListItem {
  @ApiProperty() membershipId!: string;
  @ApiProperty() organizationId!: string;
  @ApiProperty() organizationName!: string;
  @ApiProperty({ nullable: true, type: String }) displayName!: string | null;
  @ApiProperty({ example: '+91******0001' }) phone!: string;
  @ApiProperty({ enum: COMPLIANCE_STATUSES }) complianceStatus!: string;
  @ApiProperty() credentialsVerified!: number;
  @ApiProperty() credentialsPending!: number;
  @ApiProperty() credentialsRejected!: number;
}

export class CrewListPage {
  @ApiProperty({ type: [CrewListItem] }) items!: CrewListItem[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}

export class CrewMemberSummary {
  @ApiProperty() membershipId!: string;
  @ApiProperty() organizationId!: string;
  @ApiProperty() organizationName!: string;
  @ApiProperty({ nullable: true, type: String }) displayName!: string | null;
  @ApiProperty({ example: '+91******0001' }) phone!: string;
  @ApiProperty() membershipStatus!: string;
  @ApiProperty({ nullable: true, type: String }) statusReason!: string | null;
}

export class CrewDetailResponse {
  @ApiProperty({ type: CrewMemberSummary }) member!: CrewMemberSummary;
  @ApiProperty({ type: [ConsoleDocument], description: 'Credentials; sensitive numbers masked' })
  credentials!: ConsoleDocument[];
  @ApiProperty({ type: ReviewState }) review!: ReviewState;
  @ApiProperty({ type: [HistoryEntry] }) history!: HistoryEntry[];
}

// --- Policy (E2.22, E2.23) -------------------------------------------------------

export class PolicyVersionSummary {
  @ApiProperty() version!: number;
  @ApiProperty() publishedAt!: string;
  @ApiProperty() reason!: string;
  @ApiProperty({ nullable: true, type: String }) publishedByUserId!: string | null;
}

export class PolicyVersionsResponse {
  @ApiProperty({ type: PolicyVersionSummary, nullable: true })
  current!: PolicyVersionSummary | null;
  @ApiProperty({ description: 'The live requirements differ from the current version' })
  dirty!: boolean;
  @ApiProperty({ type: [PolicyVersionSummary] }) versions!: PolicyVersionSummary[];
}

export class PublishedPolicyResponse {
  @ApiProperty() version!: number;
}

// --- Review queue (E2.02) --------------------------------------------------------

export class QueueResource {
  @ApiProperty({ enum: SUBJECTS }) subjectType!: string;
  @ApiProperty() subjectId!: string;
  @ApiProperty() organizationId!: string;
  @ApiProperty() organizationName!: string;
  @ApiProperty() submittedAt!: string;
}

export class QueueDocument {
  @ApiProperty() documentId!: string;
  @ApiProperty() organizationId!: string;
  @ApiProperty() organizationName!: string;
  @ApiProperty({ enum: SUBJECTS }) subjectType!: string;
  @ApiProperty() subjectId!: string;
  @ApiProperty() documentType!: string;
  @ApiProperty() fileCount!: number;
  @ApiProperty() addedAt!: string;
}

export class ReviewQueueResponse {
  @ApiProperty({ type: [QueueResource] }) resources!: QueueResource[];
  @ApiProperty({ type: [QueueDocument] }) documents!: QueueDocument[];
}

// --- Catalogue (E2.17) -----------------------------------------------------------

export class CatalogueDocumentType {
  @ApiProperty() code!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: SUBJECTS }) subjectType!: string;
  @ApiProperty() isRequired!: boolean;
  @ApiProperty() requiresExpiry!: boolean;
  @ApiProperty({ description: 'Numbers of sensitive types are masked until revealed' })
  isSensitive!: boolean;
  @ApiProperty() description!: string;
}

export class CatalogueServiceCategory {
  @ApiProperty() code!: string;
  @ApiProperty() name!: string;
  @ApiProperty() description!: string;
  @ApiProperty() isActive!: boolean;
  @ApiProperty({ type: [String] }) requiredEquipmentItemIds!: string[];
}

export class CatalogueEquipmentItem {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: String }) description!: string | null;
  @ApiProperty() isActive!: boolean;
}

export class CatalogueResponse {
  @ApiProperty({ type: [CatalogueServiceCategory] }) serviceCategories!: CatalogueServiceCategory[];
  @ApiProperty({ type: [CatalogueDocumentType] }) documentTypes!: CatalogueDocumentType[];
  @ApiProperty({ type: [CatalogueEquipmentItem] }) equipmentItems!: CatalogueEquipmentItem[];
}
