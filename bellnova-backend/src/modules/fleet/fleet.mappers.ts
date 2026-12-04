import type { Eligibility } from './compliance.service';
import type {
  ComplianceDocument,
  ComplianceDocumentFile,
  EquipmentItem,
  PartnerProfile,
  ServiceCategory,
  Vehicle,
  VehicleEquipment,
} from './fleet.entities';

/** Plain response objects (no entity internals leak into the API). */

export const partnerProfileView = (p: PartnerProfile) => ({
  organizationId: p.organizationId,
  legalName: p.legalName,
  registeredAddress: p.registeredAddress,
  operatingCity: p.operatingCity,
  complianceStatus: p.complianceStatus,
  statusReason: p.statusReason,
  updatedAt: p.updatedAt.toISOString(),
});

export const vehicleView = (
  v: Vehicle,
  eligibility?: Eligibility,
  equipment?: VehicleEquipment[],
) => ({
  id: v.id,
  organizationId: v.organizationId,
  registrationNumber: v.registrationNumber,
  serviceCategory: v.serviceCategoryCode,
  make: v.make,
  model: v.model,
  manufactureYear: v.manufactureYear,
  complianceStatus: v.complianceStatus,
  statusReason: v.statusReason,
  ...(eligibility ? { dispatchEligibility: eligibility } : {}),
  ...(equipment
    ? {
        equipment: equipment.map((e) => ({
          equipmentItemId: e.equipmentItemId,
          isPresent: e.isPresent,
          recordedAt: e.recordedAt.toISOString(),
        })),
      }
    : {}),
  createdAt: v.createdAt.toISOString(),
  updatedAt: v.updatedAt.toISOString(),
});

export const fileView = (f: ComplianceDocumentFile) => ({
  id: f.id,
  contentType: f.contentType,
  sizeBytes: f.sizeBytes,
  sha256: f.sha256,
  uploadedAt: f.createdAt.toISOString(),
});

/** Four bullets plus the last four characters (never the whole number). */
export const maskNumber = (value: string): string =>
  value.length > 4 ? `••••${value.slice(-4)}` : '••••';

export const documentView = (
  d: ComplianceDocument,
  files: ComplianceDocumentFile[] = [],
  options: { sensitive?: boolean; masked?: boolean } = {},
) => ({
  id: d.id,
  organizationId: d.organizationId,
  subjectType: d.subjectType,
  subjectId: d.subjectId,
  documentType: d.documentTypeCode,
  documentNumber: options.masked ? maskNumber(d.documentNumber) : d.documentNumber,
  isSensitive: options.sensitive ?? false,
  isMasked: options.masked ?? false,
  issuingAuthority: d.issuingAuthority,
  issueDate: d.issueDate,
  expiryDate: d.expiryDate,
  verificationStatus: d.verificationStatus,
  verifiedByUserId: d.verifiedByUserId,
  verifiedAt: d.verifiedAt?.toISOString() ?? null,
  rejectionReason: d.rejectionReason,
  files: files.map(fileView),
  createdAt: d.createdAt.toISOString(),
});

export const equipmentItemView = (i: EquipmentItem) => ({
  id: i.id,
  name: i.name,
  description: i.description,
  isActive: i.isActive,
});

export const serviceCategoryView = (c: ServiceCategory) => ({
  code: c.code,
  name: c.name,
  description: c.description,
  isActive: c.isActive,
  requiredEquipmentItemIds: (c.requiredEquipment ?? []).map((i) => i.id).sort(),
});
