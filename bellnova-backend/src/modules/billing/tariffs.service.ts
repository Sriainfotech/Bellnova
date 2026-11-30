import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { PartnerAgreement, type SettlementCycle, TariffPlan } from './billing.entities';

export interface TariffInput {
  name: string;
  serviceCategory: string;
  channel?: 'PATIENT' | 'HOSPITAL';
  hospitalOrganizationId?: string;
  baseFarePaise: number;
  includedKm: number;
  perKmPaise: number;
  waitingFreeMinutes: number;
  waitingPerMinutePaise: number;
  categoryMultiplier: number;
  crewEquipmentChargePaise: number;
  nightSurchargePercent: number;
  nightStart?: string;
  nightEnd?: string;
  taxPercent: number;
  roadFactor: number;
}

export interface AgreementInput {
  platformFeePercent: number;
  platformFeeFixedPaise: number;
  settlementCycle: SettlementCycle;
  settlementDelayDays: number;
  effectiveFrom: string;
}

/**
 * Tariff plans and partner agreements. Every value is entered by finance; the
 * system ships with none (master instructions: never hard-code fees, rates or
 * settlement frequency). ACTIVE plans are immutable — changes are new versions.
 */
@Injectable()
export class TariffsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  // --- Tariff plans --------------------------------------------------------------

  list(): Promise<TariffPlan[]> {
    return this.dataSource
      .getRepository(TariffPlan)
      .find({ order: { serviceCategoryCode: 'ASC', status: 'ASC', createdAt: 'DESC' } });
  }

  async createDraft(input: TariffInput, actorUserId: string): Promise<TariffPlan> {
    await this.validate(input);
    return this.dataSource.transaction(async (tx) => {
      const repo = tx.getRepository(TariffPlan);
      const plan = await repo.save(
        repo.create({
          ...this.toColumns(input),
          status: 'DRAFT',
          createdByUserId: actorUserId,
        }),
      );
      await this.audit.record(
        {
          action: 'tariff.created',
          entityType: 'tariff_plan',
          entityId: plan.id,
          organizationId: plan.hospitalOrganizationId,
          actorUserId,
          metadata: { serviceCategory: plan.serviceCategoryCode, channel: plan.channel },
        },
        tx,
      );
      return plan;
    });
  }

  async updateDraft(id: string, input: TariffInput, actorUserId: string): Promise<TariffPlan> {
    await this.validate(input);
    return this.dataSource.transaction(async (tx) => {
      const plan = await this.lockPlan(tx, id);
      if (plan.status !== 'DRAFT') {
        throw new ConflictException(
          'Only DRAFT plans can be edited; publish a new version instead',
        );
      }
      Object.assign(plan, this.toColumns(input));
      await tx.getRepository(TariffPlan).save(plan);
      await this.audit.record(
        { action: 'tariff.updated', entityType: 'tariff_plan', entityId: id, actorUserId },
        tx,
      );
      return plan;
    });
  }

  /** Activates a draft; the previously active plan of the same scope is retired. */
  async activate(id: string, actorUserId: string): Promise<TariffPlan> {
    return this.dataSource.transaction(async (tx) => {
      const plan = await this.lockPlan(tx, id);
      if (plan.status !== 'DRAFT') throw new ConflictException(`Plan is already ${plan.status}`);
      const repo = tx.getRepository(TariffPlan);
      const previous = await repo.findOne({
        where: {
          serviceCategoryCode: plan.serviceCategoryCode,
          channel: plan.channel ?? IsNull(),
          hospitalOrganizationId: plan.hospitalOrganizationId ?? IsNull(),
          status: 'ACTIVE',
        },
        lock: { mode: 'pessimistic_write' },
      });
      if (previous) {
        previous.status = 'RETIRED';
        previous.retiredAt = new Date();
        await repo.save(previous);
      }
      plan.status = 'ACTIVE';
      plan.activatedAt = new Date();
      plan.activatedByUserId = actorUserId;
      await repo.save(plan);
      await this.audit.record(
        {
          action: 'tariff.activated',
          entityType: 'tariff_plan',
          entityId: id,
          organizationId: plan.hospitalOrganizationId,
          actorUserId,
          metadata: { replacedPlanId: previous?.id ?? null },
        },
        tx,
      );
      return plan;
    });
  }

  async retire(id: string, actorUserId: string): Promise<TariffPlan> {
    return this.dataSource.transaction(async (tx) => {
      const plan = await this.lockPlan(tx, id);
      if (plan.status === 'RETIRED') throw new ConflictException('Plan is already retired');
      plan.status = 'RETIRED';
      plan.retiredAt = new Date();
      await tx.getRepository(TariffPlan).save(plan);
      await this.audit.record(
        { action: 'tariff.retired', entityType: 'tariff_plan', entityId: id, actorUserId },
        tx,
      );
      return plan;
    });
  }

  /**
   * Plan selection (MILESTONE_4_PLAN §2): hospital contract plan > channel-specific
   * standard plan > generic standard plan. Only ACTIVE plans.
   */
  async select(
    manager: EntityManager,
    serviceCategory: string,
    channel: 'PATIENT' | 'HOSPITAL',
    hospitalOrganizationId: string | null,
  ): Promise<TariffPlan | null> {
    const repo = manager.getRepository(TariffPlan);
    if (hospitalOrganizationId) {
      const contract = await repo.findOne({
        where: { serviceCategoryCode: serviceCategory, hospitalOrganizationId, status: 'ACTIVE' },
      });
      if (contract) return contract;
    }
    const channelPlan = await repo.findOne({
      where: {
        serviceCategoryCode: serviceCategory,
        channel,
        hospitalOrganizationId: IsNull(),
        status: 'ACTIVE',
      },
    });
    if (channelPlan) return channelPlan;
    return repo.findOne({
      where: {
        serviceCategoryCode: serviceCategory,
        channel: IsNull(),
        hospitalOrganizationId: IsNull(),
        status: 'ACTIVE',
      },
    });
  }

  private async lockPlan(tx: EntityManager, id: string): Promise<TariffPlan> {
    const plan = await tx
      .getRepository(TariffPlan)
      .findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
    if (!plan) throw new NotFoundException('Tariff plan not found');
    return plan;
  }

  private async validate(input: TariffInput): Promise<void> {
    const [category] = await this.dataSource.query<{ is_active: boolean }[]>(
      'SELECT is_active FROM service_categories WHERE code = $1',
      [input.serviceCategory],
    );
    if (!category?.is_active) {
      throw new BadRequestException(
        `Unknown or inactive service category: ${input.serviceCategory}`,
      );
    }
    if (input.hospitalOrganizationId) {
      if (input.channel !== 'HOSPITAL') {
        throw new BadRequestException('A hospital contract plan must use channel HOSPITAL');
      }
      const [org] = await this.dataSource.query<{ type: string }[]>(
        'SELECT type FROM organizations WHERE id = $1',
        [input.hospitalOrganizationId],
      );
      if (org?.type !== 'HOSPITAL')
        throw new BadRequestException('Contract organisation must be a hospital');
    }
    if ((input.nightStart === undefined) !== (input.nightEnd === undefined)) {
      throw new BadRequestException('nightStart and nightEnd must be given together');
    }
  }

  private toColumns(input: TariffInput): Partial<TariffPlan> {
    return {
      name: input.name.trim(),
      serviceCategoryCode: input.serviceCategory,
      channel: input.channel ?? null,
      hospitalOrganizationId: input.hospitalOrganizationId ?? null,
      baseFarePaise: input.baseFarePaise,
      includedKm: input.includedKm,
      perKmPaise: input.perKmPaise,
      waitingFreeMinutes: input.waitingFreeMinutes,
      waitingPerMinutePaise: input.waitingPerMinutePaise,
      categoryMultiplier: input.categoryMultiplier,
      crewEquipmentChargePaise: input.crewEquipmentChargePaise,
      nightSurchargePercent: input.nightSurchargePercent,
      nightStart: input.nightStart ?? null,
      nightEnd: input.nightEnd ?? null,
      taxPercent: input.taxPercent,
      roadFactor: input.roadFactor,
    };
  }

  // --- Partner agreements ----------------------------------------------------------

  async createAgreement(
    organizationId: string,
    input: AgreementInput,
    actorUserId: string,
  ): Promise<PartnerAgreement> {
    const [org] = await this.dataSource.query<{ type: string }[]>(
      'SELECT type FROM organizations WHERE id = $1',
      [organizationId],
    );
    if (org?.type !== 'FLEET_PARTNER') throw new NotFoundException('Fleet partner not found');
    if (input.settlementCycle === 'WEEKLY' && input.settlementDelayDays !== 0) {
      throw new BadRequestException('settlementDelayDays applies only to DAYS_AFTER_TRIP');
    }
    return this.dataSource.transaction(async (tx) => {
      const repo = tx.getRepository(PartnerAgreement);
      const previous = await repo.findOne({
        where: { organizationId, status: 'ACTIVE' },
        lock: { mode: 'pessimistic_write' },
      });
      if (previous) {
        previous.status = 'RETIRED';
        previous.retiredAt = new Date();
        await repo.save(previous);
      }
      const agreement = await repo.save(
        repo.create({ ...input, organizationId, status: 'ACTIVE', createdByUserId: actorUserId }),
      );
      await this.audit.record(
        {
          action: 'partner_agreement.created',
          entityType: 'partner_agreement',
          entityId: agreement.id,
          organizationId,
          actorUserId,
          metadata: {
            platformFeePercent: input.platformFeePercent,
            platformFeeFixedPaise: input.platformFeeFixedPaise,
            settlementCycle: input.settlementCycle,
            settlementDelayDays: input.settlementDelayDays,
            replacedAgreementId: previous?.id ?? null,
          },
        },
        tx,
      );
      return agreement;
    });
  }

  activeAgreement(
    manager: EntityManager,
    organizationId: string,
  ): Promise<PartnerAgreement | null> {
    return manager
      .getRepository(PartnerAgreement)
      .findOne({ where: { organizationId, status: 'ACTIVE' } });
  }

  listAgreements(organizationId: string): Promise<PartnerAgreement[]> {
    return this.dataSource
      .getRepository(PartnerAgreement)
      .find({ where: { organizationId }, order: { createdAt: 'DESC' } });
  }
}
