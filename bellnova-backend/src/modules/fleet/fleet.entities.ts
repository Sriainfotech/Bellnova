import {
  Column,
  CreateDateColumn,
  Entity,
  JoinTable,
  ManyToMany,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export const COMPLIANCE_STATUSES = [
  'DRAFT',
  'PENDING',
  'APPROVED',
  'SUSPENDED',
  'EXPIRED',
  'REJECTED',
] as const;
export type ComplianceStatus = (typeof COMPLIANCE_STATUSES)[number];

export const SUBJECT_TYPES = ['PARTNER', 'VEHICLE', 'CREW'] as const;
export type SubjectType = (typeof SUBJECT_TYPES)[number];

export type OnboardingSource = 'FLEET_PORTAL' | 'ADMIN';

export type VerificationStatus = 'PENDING' | 'VERIFIED' | 'REJECTED';

@Entity({ name: 'equipment_items' })
export class EquipmentItem {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  @Column({ type: 'text', nullable: true }) description!: string | null;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}

@Entity({ name: 'service_categories' })
export class ServiceCategory {
  @PrimaryColumn({ type: 'varchar', length: 40 }) code!: string;
  @Column({ type: 'varchar', length: 80 }) name!: string;
  @Column({ type: 'text' }) description!: string;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive!: boolean;
  @Column({ name: 'sort_order', type: 'integer', default: 0 }) sortOrder!: number;

  /** Equipment that must be recorded as present before a vehicle of this category is approved. */
  @ManyToMany(() => EquipmentItem)
  @JoinTable({
    name: 'service_category_equipment',
    joinColumn: { name: 'service_category_code', referencedColumnName: 'code' },
    inverseJoinColumn: { name: 'equipment_item_id', referencedColumnName: 'id' },
  })
  requiredEquipment!: EquipmentItem[];
}

@Entity({ name: 'document_types' })
export class DocumentType {
  @PrimaryColumn({ type: 'varchar', length: 40 }) code!: string;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  @Column({ name: 'subject_type', type: 'varchar', length: 16 }) subjectType!: SubjectType;
  @Column({ name: 'is_required', type: 'boolean', default: false }) isRequired!: boolean;
  @Column({ name: 'requires_expiry', type: 'boolean', default: false }) requiresExpiry!: boolean;
  @Column({ name: 'is_sensitive', type: 'boolean', default: false }) isSensitive!: boolean;
  @Column({ type: 'text' }) description!: string;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}

@Entity({ name: 'partner_profiles' })
export class PartnerProfile {
  @PrimaryColumn({ name: 'organization_id', type: 'uuid' }) organizationId!: string;
  @Column({ name: 'legal_name', type: 'varchar', length: 200 }) legalName!: string;
  @Column({ name: 'registered_address', type: 'varchar', length: 500 }) registeredAddress!: string;
  @Column({ name: 'operating_city', type: 'varchar', length: 100 }) operatingCity!: string;
  @Column({ name: 'compliance_status', type: 'varchar', length: 16, default: 'DRAFT' })
  complianceStatus!: ComplianceStatus;
  @Column({ name: 'status_reason', type: 'varchar', length: 500, nullable: true })
  statusReason!: string | null;
  /** Marker (not a status): a reviewer has started working on a PENDING partner (D-08). */
  @Column({ name: 'review_started_at', type: 'timestamptz', nullable: true })
  reviewStartedAt!: Date | null;
  @Column({ name: 'review_started_by_user_id', type: 'uuid', nullable: true })
  reviewStartedByUserId!: string | null;
  @Column({ name: 'onboarding_source', type: 'varchar', length: 16, default: 'FLEET_PORTAL' })
  onboardingSource!: OnboardingSource;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}

@Entity({ name: 'vehicles' })
export class Vehicle {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organization_id', type: 'uuid' }) organizationId!: string;
  @Column({ name: 'registration_number', type: 'varchar', length: 20 }) registrationNumber!: string;
  @Column({ name: 'service_category_code', type: 'varchar', length: 40 })
  serviceCategoryCode!: string;
  @Column({ type: 'varchar', length: 60, nullable: true }) make!: string | null;
  @Column({ type: 'varchar', length: 60, nullable: true }) model!: string | null;
  @Column({ name: 'manufacture_year', type: 'smallint', nullable: true })
  manufactureYear!: number | null;
  @Column({ name: 'compliance_status', type: 'varchar', length: 16, default: 'DRAFT' })
  complianceStatus!: ComplianceStatus;
  @Column({ name: 'status_reason', type: 'varchar', length: 500, nullable: true })
  statusReason!: string | null;
  @Column({ name: 'created_by_user_id', type: 'uuid', nullable: true })
  createdByUserId!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}

@Entity({ name: 'vehicle_equipment' })
export class VehicleEquipment {
  @PrimaryColumn({ name: 'vehicle_id', type: 'uuid' }) vehicleId!: string;
  @PrimaryColumn({ name: 'equipment_item_id', type: 'uuid' }) equipmentItemId!: string;
  @Column({ name: 'is_present', type: 'boolean' }) isPresent!: boolean;
  @Column({ name: 'recorded_by_user_id', type: 'uuid', nullable: true })
  recordedByUserId!: string | null;
  @Column({ name: 'recorded_at', type: 'timestamptz' }) recordedAt!: Date;
}

@Entity({ name: 'crew_compliance' })
export class CrewCompliance {
  @PrimaryColumn({ name: 'membership_id', type: 'uuid' }) membershipId!: string;
  @Column({ name: 'organization_id', type: 'uuid' }) organizationId!: string;
  @Column({ name: 'compliance_status', type: 'varchar', length: 16, default: 'DRAFT' })
  complianceStatus!: ComplianceStatus;
  @Column({ name: 'status_reason', type: 'varchar', length: 500, nullable: true })
  statusReason!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt!: Date;
}

@Entity({ name: 'compliance_documents' })
export class ComplianceDocument {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'organization_id', type: 'uuid' }) organizationId!: string;
  @Column({ name: 'subject_type', type: 'varchar', length: 16 }) subjectType!: SubjectType;
  @Column({ name: 'subject_id', type: 'uuid' }) subjectId!: string;
  @Column({ name: 'document_type_code', type: 'varchar', length: 40 }) documentTypeCode!: string;
  @Column({ name: 'document_number', type: 'varchar', length: 64 }) documentNumber!: string;
  @Column({ name: 'issuing_authority', type: 'varchar', length: 120, nullable: true })
  issuingAuthority!: string | null;
  /** ISO date (YYYY-MM-DD); TypeORM returns postgres `date` as a string. */
  @Column({ name: 'issue_date', type: 'date', nullable: true }) issueDate!: string | null;
  @Column({ name: 'expiry_date', type: 'date', nullable: true }) expiryDate!: string | null;
  @Column({ name: 'verification_status', type: 'varchar', length: 16, default: 'PENDING' })
  verificationStatus!: VerificationStatus;
  @Column({ name: 'verified_by_user_id', type: 'uuid', nullable: true })
  verifiedByUserId!: string | null;
  @Column({ name: 'verified_at', type: 'timestamptz', nullable: true }) verifiedAt!: Date | null;
  @Column({ name: 'rejection_reason', type: 'varchar', length: 500, nullable: true })
  rejectionReason!: string | null;
  @Column({ name: 'created_by_user_id', type: 'uuid', nullable: true })
  createdByUserId!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

@Entity({ name: 'compliance_document_files' })
export class ComplianceDocumentFile {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'document_id', type: 'uuid' }) documentId!: string;
  @Column({ name: 'organization_id', type: 'uuid' }) organizationId!: string;
  @Column({ name: 'storage_key', type: 'varchar', length: 300 }) storageKey!: string;
  @Column({ name: 'content_type', type: 'varchar', length: 60 }) contentType!: string;
  @Column({ name: 'size_bytes', type: 'integer' }) sizeBytes!: number;
  @Column({ type: 'char', length: 64 }) sha256!: string;
  @Column({ name: 'uploaded_by_user_id', type: 'uuid', nullable: true })
  uploadedByUserId!: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

@Entity({ name: 'compliance_policy_versions' })
export class CompliancePolicyVersion {
  @PrimaryColumn({ type: 'integer' }) version!: number;
  @Column({ type: 'jsonb' }) snapshot!: Record<string, unknown>;
  @Column({ type: 'varchar', length: 500 }) reason!: string;
  @Column({ name: 'published_by_user_id', type: 'uuid', nullable: true })
  publishedByUserId!: string | null;
  @Column({ name: 'published_at', type: 'timestamptz', default: () => 'now()' })
  publishedAt!: Date;
}

@Entity({ name: 'document_reveals' })
export class DocumentReveal {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'document_id', type: 'uuid' }) documentId!: string;
  @Column({ name: 'user_id', type: 'uuid' }) userId!: string;
  @Column({ type: 'varchar', length: 500 }) reason!: string;
  @Column({ name: 'expires_at', type: 'timestamptz' }) expiresAt!: Date;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

export const FLEET_ENTITIES = [
  EquipmentItem,
  ServiceCategory,
  DocumentType,
  PartnerProfile,
  Vehicle,
  VehicleEquipment,
  CrewCompliance,
  ComplianceDocument,
  ComplianceDocumentFile,
  CompliancePolicyVersion,
  DocumentReveal,
];
