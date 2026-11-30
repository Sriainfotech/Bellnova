import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In } from 'typeorm';
import { maskPhone } from '../users/phone';
import { AuditService } from '../audit/audit.service';
import { ComplianceService, type Eligibility } from './compliance.service';
import { normaliseRegistration } from './compliance-rules';
import {
  type ComplianceStatus,
  EquipmentItem,
  PartnerProfile,
  ServiceCategory,
  Vehicle,
  VehicleEquipment,
} from './fleet.entities';

export interface PartnerProfileInput {
  legalName: string;
  registeredAddress: string;
  operatingCity: string;
}

export interface VehicleInput {
  registrationNumber: string;
  serviceCategory: string;
  make?: string;
  model?: string;
  manufactureYear?: number;
}

export interface CrewMember {
  membershipId: string;
  userId: string;
  displayName: string | null;
  phone: string;
  membershipStatus: string;
  complianceStatus: ComplianceStatus;
  statusReason: string | null;
  eligibility: Eligibility;
}

/** Only DRAFT resources may be edited; anything else must be returned or re-submitted. */
const assertEditable = (status: ComplianceStatus, what: string): void => {
  if (status !== 'DRAFT') {
    throw new ConflictException(`${what} can only be edited while in DRAFT (current: ${status})`);
  }
};

@Injectable()
export class FleetService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly compliance: ComplianceService,
    private readonly audit: AuditService,
  ) {}

  // --- Partner profile ---------------------------------------------------------

  async getPartnerProfile(organizationId: string): Promise<PartnerProfile | null> {
    await this.compliance.assertFleetPartner(organizationId);
    return this.dataSource.getRepository(PartnerProfile).findOne({ where: { organizationId } });
  }

  async upsertPartnerProfile(
    organizationId: string,
    input: PartnerProfileInput,
    actorUserId: string,
  ): Promise<PartnerProfile> {
    return this.dataSource.transaction(async (tx) => {
      await this.compliance.assertFleetPartner(organizationId, tx);
      const repo = tx.getRepository(PartnerProfile);
      const existing = await repo.findOne({
        where: { organizationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (existing) assertEditable(existing.complianceStatus, 'Partner profile');

      const profile = await repo.save(
        repo.create({
          ...(existing ?? { organizationId, complianceStatus: 'DRAFT' as const }),
          legalName: input.legalName.trim(),
          registeredAddress: input.registeredAddress.trim(),
          operatingCity: input.operatingCity.trim(),
        }),
      );
      await this.audit.record(
        {
          action: existing ? 'partner_profile.updated' : 'partner_profile.created',
          entityType: 'partner',
          entityId: organizationId,
          organizationId,
          actorUserId,
        },
        tx,
      );
      return profile;
    });
  }

  // --- Vehicles ----------------------------------------------------------------

  async listVehicles(
    organizationId: string,
  ): Promise<{ vehicle: Vehicle; eligibility: Eligibility }[]> {
    await this.compliance.assertFleetPartner(organizationId);
    const vehicles = await this.dataSource
      .getRepository(Vehicle)
      .find({ where: { organizationId }, order: { createdAt: 'ASC' } });
    const eligibility = await this.compliance.vehicleEligibility(organizationId, vehicles);
    return vehicles.map((vehicle) => ({
      vehicle,
      eligibility: eligibility.get(vehicle.id) as Eligibility,
    }));
  }

  async getVehicle(
    organizationId: string,
    vehicleId: string,
  ): Promise<{ vehicle: Vehicle; eligibility: Eligibility; equipment: VehicleEquipment[] }> {
    await this.compliance.assertFleetPartner(organizationId);
    const vehicle = await this.dataSource
      .getRepository(Vehicle)
      .findOne({ where: { id: vehicleId, organizationId } });
    if (!vehicle) throw new NotFoundException('Vehicle not found');
    const eligibility = await this.compliance.vehicleEligibility(organizationId, [vehicle]);
    const equipment = await this.dataSource
      .getRepository(VehicleEquipment)
      .find({ where: { vehicleId } });
    return { vehicle, eligibility: eligibility.get(vehicle.id) as Eligibility, equipment };
  }

  async createVehicle(
    organizationId: string,
    input: VehicleInput,
    actorUserId: string,
  ): Promise<Vehicle> {
    const registrationNumber = this.validRegistration(input.registrationNumber);
    return this.dataSource.transaction(async (tx) => {
      await this.compliance.assertFleetPartner(organizationId, tx);
      await this.assertActiveCategory(input.serviceCategory);
      const repo = tx.getRepository(Vehicle);
      if (await repo.exists({ where: { registrationNumber } })) {
        throw new ConflictException(
          'A vehicle with this registration number is already registered',
        );
      }
      const vehicle = await repo.save(
        repo.create({
          organizationId,
          registrationNumber,
          serviceCategoryCode: input.serviceCategory,
          make: input.make?.trim() || null,
          model: input.model?.trim() || null,
          manufactureYear: input.manufactureYear ?? null,
          complianceStatus: 'DRAFT',
          createdByUserId: actorUserId,
        }),
      );
      await this.audit.record(
        {
          action: 'vehicle.created',
          entityType: 'vehicle',
          entityId: vehicle.id,
          organizationId,
          actorUserId,
          metadata: { registration: registrationNumber, serviceCategory: input.serviceCategory },
        },
        tx,
      );
      return vehicle;
    });
  }

  async updateVehicle(
    organizationId: string,
    vehicleId: string,
    input: Partial<VehicleInput>,
    actorUserId: string,
  ): Promise<Vehicle> {
    return this.dataSource.transaction(async (tx) => {
      await this.compliance.assertFleetPartner(organizationId, tx);
      const repo = tx.getRepository(Vehicle);
      const vehicle = await repo.findOne({
        where: { id: vehicleId, organizationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!vehicle) throw new NotFoundException('Vehicle not found');
      assertEditable(vehicle.complianceStatus, 'Vehicle');

      if (input.registrationNumber !== undefined) {
        const registrationNumber = this.validRegistration(input.registrationNumber);
        if (
          registrationNumber !== vehicle.registrationNumber &&
          (await repo.exists({ where: { registrationNumber } }))
        ) {
          throw new ConflictException(
            'A vehicle with this registration number is already registered',
          );
        }
        vehicle.registrationNumber = registrationNumber;
      }
      if (input.serviceCategory !== undefined) {
        await this.assertActiveCategory(input.serviceCategory);
        vehicle.serviceCategoryCode = input.serviceCategory;
      }
      if (input.make !== undefined) vehicle.make = input.make.trim() || null;
      if (input.model !== undefined) vehicle.model = input.model.trim() || null;
      if (input.manufactureYear !== undefined) vehicle.manufactureYear = input.manufactureYear;
      await repo.save(vehicle);

      await this.audit.record(
        {
          action: 'vehicle.updated',
          entityType: 'vehicle',
          entityId: vehicle.id,
          organizationId,
          actorUserId,
          metadata: { changedFields: Object.keys(input).sort() },
        },
        tx,
      );
      return vehicle;
    });
  }

  /** Records which checklist items are present on a vehicle (DRAFT only). */
  async recordEquipment(
    organizationId: string,
    vehicleId: string,
    items: { equipmentItemId: string; isPresent: boolean }[],
    actorUserId: string,
  ): Promise<VehicleEquipment[]> {
    return this.dataSource.transaction(async (tx) => {
      await this.compliance.assertFleetPartner(organizationId, tx);
      const vehicle = await tx.getRepository(Vehicle).findOne({
        where: { id: vehicleId, organizationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!vehicle) throw new NotFoundException('Vehicle not found');
      assertEditable(vehicle.complianceStatus, 'Vehicle equipment');

      const ids = [...new Set(items.map((i) => i.equipmentItemId))];
      if (ids.length !== items.length) throw new BadRequestException('Duplicate equipment items');
      const known = await tx
        .getRepository(EquipmentItem)
        .find({ where: { id: In(ids), isActive: true } });
      if (known.length !== ids.length) {
        throw new BadRequestException('Unknown or inactive equipment item(s)');
      }

      const repo = tx.getRepository(VehicleEquipment);
      const now = new Date();
      await repo.save(
        items.map((i) =>
          repo.create({
            vehicleId,
            equipmentItemId: i.equipmentItemId,
            isPresent: i.isPresent,
            recordedByUserId: actorUserId,
            recordedAt: now,
          }),
        ),
      );
      await this.audit.record(
        {
          action: 'vehicle.equipment_recorded',
          entityType: 'vehicle',
          entityId: vehicleId,
          organizationId,
          actorUserId,
          metadata: {
            present: items
              .filter((i) => i.isPresent)
              .map((i) => i.equipmentItemId)
              .sort(),
            absent: items
              .filter((i) => !i.isPresent)
              .map((i) => i.equipmentItemId)
              .sort(),
          },
        },
        tx,
      );
      return repo.find({ where: { vehicleId } });
    });
  }

  // --- Crew ----------------------------------------------------------------------

  /** Members of the fleet partner holding the DRIVER_EMT role. */
  async listCrew(organizationId: string): Promise<CrewMember[]> {
    await this.compliance.assertFleetPartner(organizationId);
    const rows = await this.dataSource.query<
      {
        membership_id: string;
        user_id: string;
        display_name: string | null;
        phone_e164: string;
        membership_status: string;
        compliance_status: ComplianceStatus | null;
        status_reason: string | null;
      }[]
    >(
      `SELECT m.id AS membership_id, u.id AS user_id, u.display_name, u.phone_e164,
              m.status AS membership_status, cc.compliance_status, cc.status_reason
         FROM organization_memberships m
         JOIN users u ON u.id = m.user_id
         JOIN membership_roles mr ON mr.membership_id = m.id
         JOIN roles r ON r.id = mr.role_id AND r.code = 'DRIVER_EMT'
         LEFT JOIN crew_compliance cc ON cc.membership_id = m.id
        WHERE m.organization_id = $1 AND m.status <> 'REVOKED'
        ORDER BY m.created_at`,
      [organizationId],
    );
    const eligibility = await this.compliance.crewEligibility(
      organizationId,
      rows.map((r) => ({ membershipId: r.membership_id, status: r.compliance_status ?? 'DRAFT' })),
    );
    return rows.map((r) => {
      const base = eligibility.get(r.membership_id) as Eligibility;
      const membershipBlocked = r.membership_status !== 'ACTIVE';
      return {
        membershipId: r.membership_id,
        userId: r.user_id,
        displayName: r.display_name,
        phone: maskPhone(r.phone_e164),
        membershipStatus: r.membership_status,
        complianceStatus: r.compliance_status ?? 'DRAFT',
        statusReason: r.status_reason,
        eligibility: membershipBlocked
          ? {
              eligible: false,
              blockingReasons: [`Membership is ${r.membership_status}`, ...base.blockingReasons],
            }
          : base,
      };
    });
  }

  // --- helpers -------------------------------------------------------------------

  private validRegistration(raw: string): string {
    const normalised = normaliseRegistration(raw);
    if (!/^[A-Z0-9]{4,20}$/.test(normalised)) {
      throw new BadRequestException('registrationNumber must contain 4-20 letters or digits');
    }
    return normalised;
  }

  private async assertActiveCategory(code: string): Promise<void> {
    const category = await this.dataSource
      .getRepository(ServiceCategory)
      .findOne({ where: { code } });
    if (!category || !category.isActive) {
      throw new BadRequestException(`Unknown or inactive service category: ${code}`);
    }
  }
}
