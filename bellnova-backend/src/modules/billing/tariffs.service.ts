import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import type { AppConfigService } from '../../config/config.helpers';
import { AuditService } from '../audit/audit.service';
import { todayIn } from '../fleet/compliance-rules';
import { PartnerAgreement, type SettlementCycle, TariffPlan } from './billing.entities';
import { NEXT_STATUS, publishVerdict, refusal, signOffProblem } from './tariff-rules';

export interface TariffInput {
  name: string;
  /** Plans that share a label are one version of the rate card (D-16). */
  versionLabel?: string;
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
    @Inject(ConfigService) private readonly config: AppConfigService,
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
      const refused = refusal('EDIT', plan.status);
      if (refused) throw new ConflictException(refused);
      Object.assign(plan, this.toColumns(input));
      await tx.getRepository(TariffPlan).save(plan);
      await this.audit.record(
        { action: 'tariff.updated', entityType: 'tariff_plan', entityId: id, actorUserId },
        tx,
      );
      return plan;
    });
  }

  /** DRAFT -> PENDING_SIGNOFF. Locks the values so the client signs off what they saw. */
  async submit(id: string, actorUserId: string, reason: string | null): Promise<TariffPlan> {
    return this.dataSource.transaction(async (tx) => {
      const plan = await this.lockPlan(tx, id);
      const refused = refusal('SUBMIT', plan.status);
      if (refused) throw new ConflictException(refused);
      plan.status = NEXT_STATUS.SUBMIT;
      await tx.getRepository(TariffPlan).save(plan);
      await this.audit.record(
        {
          action: 'tariff.submitted',
          entityType: 'tariff_plan',
          entityId: id,
          organizationId: plan.hospitalOrganizationId,
          actorUserId,
          reason,
          metadata: { versionLabel: plan.versionLabel },
        },
        tx,
      );
      return plan;
    });
  }

  /**
   * PENDING_SIGNOFF -> APPROVED: records the client's written sign-off (a reference to
   * where it lives, and the date the rates take effect). Staff do not invent the
   * approval; they record it (P4-D2, P4-D3).
   */
  async signOff(
    id: string,
    input: { reference: string; effectiveFrom: string },
    actorUserId: string,
  ): Promise<TariffPlan> {
    const problem = signOffProblem(input);
    if (problem) throw new BadRequestException(problem);
    return this.dataSource.transaction(async (tx) => {
      const plan = await this.lockPlan(tx, id);
      const refused = refusal('SIGN_OFF', plan.status);
      if (refused) throw new ConflictException(refused);
      plan.status = NEXT_STATUS.SIGN_OFF;
      plan.signoffReference = input.reference.trim();
      plan.effectiveFrom = input.effectiveFrom;
      plan.signedOffByUserId = actorUserId;
      plan.signedOffAt = new Date();
      await tx.getRepository(TariffPlan).save(plan);
      await this.audit.record(
        {
          action: 'tariff.signed_off',
          entityType: 'tariff_plan',
          entityId: id,
          organizationId: plan.hospitalOrganizationId,
          actorUserId,
          reason: plan.signoffReference,
          metadata: { versionLabel: plan.versionLabel, effectiveFrom: input.effectiveFrom },
        },
        tx,
      );
      return plan;
    });
  }

  /**
   * Publishes an APPROVED plan on or after its effective date; the previously active
   * plan of the same scope is retired. With maker-checker on, the publisher is not the
   * person who made the plan (P4-D3); with it off the audit row says it was self-decided.
   */
  async activate(id: string, actorUserId: string): Promise<TariffPlan> {
    return this.dataSource.transaction(async (tx) => {
      const plan = await this.lockPlan(tx, id);
      const verdict = publishVerdict({
        status: plan.status,
        effectiveFrom: plan.effectiveFrom,
        signoffReference: plan.signoffReference,
        createdByUserId: plan.createdByUserId,
        publisherUserId: actorUserId,
        today: todayIn(this.config.get('COMPLIANCE_TIMEZONE', { infer: true })),
        makerCheckerEnabled: this.config.get('MAKER_CHECKER_ENABLED', { infer: true }),
      });
      if (verdict.problem?.status === 403) throw new ForbiddenException(verdict.problem.message);
      if (verdict.problem) throw new ConflictException(verdict.problem.message);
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
      plan.status = NEXT_STATUS.PUBLISH;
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
          reason: plan.signoffReference,
          metadata: {
            replacedPlanId: previous?.id ?? null,
            versionLabel: plan.versionLabel,
            effectiveFrom: plan.effectiveFrom,
            selfDecided: verdict.selfDecided,
          },
        },
        tx,
      );
      return plan;
    });
  }

  async retire(id: string, actorUserId: string, reason: string | null): Promise<TariffPlan> {
    return this.dataSource.transaction(async (tx) => {
      const plan = await this.lockPlan(tx, id);
      const refused = refusal('RETIRE', plan.status);
      if (refused) throw new ConflictException(refused);
      plan.status = NEXT_STATUS.RETIRE;
      plan.retiredAt = new Date();
      await tx.getRepository(TariffPlan).save(plan);
      await this.audit.record(
        {
          action: 'tariff.retired',
          entityType: 'tariff_plan',
          entityId: id,
          actorUserId,
          reason,
        },
        tx,
      );
      return plan;
    });
  }

  async get(id: string): Promise<TariffPlan> {
    const plan = await this.dataSource.getRepository(TariffPlan).findOne({ where: { id } });
    if (!plan) throw new NotFoundException('Tariff plan not found');
    return plan;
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
      versionLabel: input.versionLabel?.trim() || null,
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
