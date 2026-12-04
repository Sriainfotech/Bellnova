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
import { DataSource, EntityManager } from 'typeorm';
import type { AppConfigService } from '../../config/config.helpers';
import { AccessControlService } from '../access-control/access-control.service';
import { AuditService } from '../audit/audit.service';
import {
  checkDecision,
  FINANCE_SETTINGS,
  isFinanceSetting,
  subjectOf,
  validateProposal,
  type Proposal,
  type SettingValue,
} from './config-rules';
import type {
  ChangeRequestListQuery,
  ChangeRequestPageResponse,
  ChangeRequestResponse,
  ProposeChangeDto,
  ServiceZoneResponse,
  SettingResponse,
} from './dto/platform-config.dto';

interface RequestRow {
  id: string;
  target: Proposal['target'];
  action: Proposal['action'];
  payload: Record<string, unknown>;
  reason: string;
  sign_off_reference: string;
  status: string;
  proposed_by: string;
  proposed_by_name: string | null;
  proposed_at: Date;
  decided_by: string | null;
  decided_by_name: string | null;
  decided_at: Date | null;
  decision_reason: string | null;
}

const REQUEST_SELECT = `
  SELECT r.id, r.target, r.action, r.payload, r.reason, r.sign_off_reference, r.status,
         r.proposed_by, pu.display_name AS proposed_by_name, r.proposed_at,
         r.decided_by, du.display_name AS decided_by_name, r.decided_at, r.decision_reason
    FROM config_change_requests r
    JOIN users pu ON pu.id = r.proposed_by
    LEFT JOIN users du ON du.id = r.decided_by`;

/**
 * Nothing reads the dispatch settings yet: dispatch still uses its own fixed values until the business signs them
 * off (OQ-020). The screen says so, driven by this flag. Finance settings are read by billing as soon as they hold
 * a signed-off value, so they are in effect then.
 */
const SETTINGS_IN_EFFECT = false;

/**
 * Zones, service categories and platform settings: read models and the change-request workflow (E3.11 to E3.15).
 * What a proposal may contain and who may decide it is in `config-rules.ts`.
 */
@Injectable()
export class PlatformConfigService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ConfigService) private readonly config: AppConfigService,
    private readonly audit: AuditService,
    private readonly access: AccessControlService,
  ) {}

  /**
   * Finance owns its settings: they need the finance permissions, everything else the config ones (P4-D4).
   * Checked here, not by a route decorator, because the permission depends on what the change is about.
   */
  private async requirePermission(
    userId: string,
    permission: string,
    what: 'propose' | 'decide',
  ): Promise<void> {
    const held = await this.access.getPlatformPermissions(userId);
    if (!held.has(permission)) {
      throw new ForbiddenException(`You do not have permission to ${what} this kind of change`);
    }
  }

  /** With this on, nobody decides their own proposal (D-14). Off only on a developer machine. */
  makerCheckerEnabled(): boolean {
    return this.config.get('MAKER_CHECKER_ENABLED', { infer: true });
  }

  listZones(): Promise<ServiceZoneResponse[]> {
    return this.dataSource.query<ServiceZoneResponse[]>(
      `SELECT id, name, status FROM service_zones ORDER BY lower(name)`,
    );
  }

  async listSettings(): Promise<SettingResponse[]> {
    const rows = await this.dataSource.query<
      {
        key: string;
        value: SettingValue | null;
        is_placeholder: boolean;
        open_question: string | null;
        updated_at: Date;
      }[]
    >(
      // Finance settings are read and changed on the finance screens (F-03), not here (A-09).
      `SELECT key, value, is_placeholder, open_question, updated_at FROM platform_settings
        WHERE key <> ALL($1::text[]) ORDER BY key`,
      [[...FINANCE_SETTINGS]],
    );
    return rows.map((r) => ({
      key: r.key,
      value: r.value ?? undefined,
      isPlaceholder: r.is_placeholder,
      openQuestion: r.open_question,
      inEffect: SETTINGS_IN_EFFECT || (isFinanceSetting(r.key) && r.value !== null),
      updatedAt: new Date(r.updated_at).toISOString(),
    }));
  }

  async listRequests(query: ChangeRequestListQuery): Promise<ChangeRequestPageResponse> {
    const params: unknown[] = [];
    let where = '';
    if (query.status) {
      params.push(query.status);
      where = 'WHERE r.status = $1';
    }
    const [{ total }] = await this.dataSource.query<{ total: number }[]>(
      `SELECT count(*)::int AS total FROM config_change_requests r ${where}`,
      params,
    );
    const rows = await this.dataSource.query<RequestRow[]>(
      `${REQUEST_SELECT} ${where}
        ORDER BY (r.status = 'PENDING_APPROVAL') DESC, r.proposed_at DESC, r.id
        LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`,
      params,
    );
    return {
      items: rows.map(toResponse),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async propose(dto: ProposeChangeDto, actorUserId: string): Promise<ChangeRequestResponse> {
    const checked = validateProposal(dto.target, dto.action, dto.payload);
    if (!checked.ok) {
      throw new BadRequestException({
        message: 'The change is not valid',
        details: checked.problems,
      });
    }
    const reason = dto.reason.trim();
    const signOffReference = dto.signOffReference.trim();
    if (!reason || !signOffReference) {
      throw new BadRequestException('reason and signOffReference are required');
    }
    const finance =
      checked.proposal.target === 'SETTING' && isFinanceSetting(checked.proposal.payload.key);
    await this.requirePermission(
      actorUserId,
      finance ? 'platform.finance.manage' : 'platform.config.propose',
      'propose',
    );

    return this.dataSource.transaction(async (tx) => {
      const problem = await this.findProblem(tx, checked.proposal);
      if (problem) throw new ConflictException(problem);

      const [{ id }] = await tx.query<{ id: string }[]>(
        `INSERT INTO config_change_requests (target, action, payload, reason, sign_off_reference, proposed_by)
         VALUES ($1, $2, $3::jsonb, $4, $5, $6) RETURNING id`,
        [
          checked.proposal.target,
          checked.proposal.action,
          JSON.stringify(checked.proposal.payload),
          reason,
          signOffReference,
          actorUserId,
        ],
      );
      await this.audit.record(
        {
          action: 'config.change_proposed',
          entityType: 'config_change_request',
          entityId: id,
          actorUserId,
          reason,
          metadata: {
            target: checked.proposal.target,
            changeAction: checked.proposal.action,
            subject: subjectOf(checked.proposal),
            signOffReference,
          },
        },
        tx,
      );
      return this.load(tx, id);
    });
  }

  async decide(
    requestId: string,
    decision: 'APPROVE' | 'REJECT',
    rawReason: string,
    actorUserId: string,
  ): Promise<ChangeRequestResponse> {
    const reason = rawReason.trim();
    if (!reason) throw new BadRequestException('reason is required');

    return this.dataSource.transaction(async (tx) => {
      const locked = await tx.query<
        {
          status: RequestRow['status'];
          proposed_by: string;
          target: Proposal['target'];
          action: Proposal['action'];
          payload: Proposal['payload'];
        }[]
      >(
        `SELECT status, proposed_by, target, action, payload
           FROM config_change_requests WHERE id = $1 FOR UPDATE`,
        [requestId],
      );
      const request = locked[0];
      if (!request) throw new NotFoundException('Change request not found');
      const finance =
        request.target === 'SETTING' &&
        isFinanceSetting((request.payload as { key?: unknown }).key);
      await this.requirePermission(
        actorUserId,
        finance ? 'platform.finance.approve' : 'platform.config.approve',
        'decide',
      );

      const problem = checkDecision({
        status: request.status as 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED',
        proposedBy: request.proposed_by,
        decidedBy: actorUserId,
        makerCheckerEnabled: this.makerCheckerEnabled(),
      });
      if (problem === 'ALREADY_DECIDED') {
        throw new ConflictException('This change request has already been decided');
      }
      if (problem === 'SAME_PERSON') {
        throw new ForbiddenException(
          'A change must be approved by someone other than the person who proposed it',
        );
      }

      if (decision === 'APPROVE') {
        // Revalidate: the data may have changed since the proposal. A conflict here changes nothing.
        const checked = validateProposal(request.target, request.action, request.payload);
        if (!checked.ok) throw new ConflictException(checked.problems.join('; '));
        const stale = await this.findProblem(tx, checked.proposal);
        if (stale) throw new ConflictException(stale);
        await this.apply(tx, checked.proposal);
      }

      await tx.query(
        `UPDATE config_change_requests
            SET status = $2, decided_by = $3, decided_at = now(), decision_reason = $4
          WHERE id = $1`,
        [requestId, decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', actorUserId, reason],
      );
      await this.audit.record(
        {
          action: decision === 'APPROVE' ? 'config.change_approved' : 'config.change_rejected',
          entityType: 'config_change_request',
          entityId: requestId,
          actorUserId,
          reason,
          metadata: {
            target: request.target,
            changeAction: request.action,
            subject: subjectOf({ target: request.target, payload: request.payload }),
            proposedByUserId: request.proposed_by,
            selfDecided: request.proposed_by === actorUserId,
          },
        },
        tx,
      );
      return this.load(tx, requestId);
    });
  }

  /** Why the change cannot be applied to today's data, or null. */
  private async findProblem(manager: EntityManager, proposal: Proposal): Promise<string | null> {
    if (proposal.target === 'ZONE') {
      if (proposal.action === 'CREATE') {
        const dup = await manager.query<unknown[]>(
          `SELECT 1 FROM service_zones WHERE lower(name) = lower($1)`,
          [proposal.payload.name],
        );
        return dup.length > 0 ? 'A zone with this name already exists' : null;
      }
      const [zone] = await manager.query<{ id: string }[]>(
        `SELECT id FROM service_zones WHERE id = $1`,
        [proposal.payload.id],
      );
      if (!zone) return 'This zone does not exist';
      if (proposal.payload.name) {
        const dup = await manager.query<unknown[]>(
          `SELECT 1 FROM service_zones WHERE lower(name) = lower($1) AND id <> $2`,
          [proposal.payload.name, proposal.payload.id],
        );
        if (dup.length > 0) return 'A zone with this name already exists';
      }
      return null;
    }
    if (proposal.target === 'CATEGORY') {
      const exists = await manager.query<unknown[]>(
        `SELECT 1 FROM service_categories WHERE code = $1`,
        [proposal.payload.key],
      );
      if (proposal.action === 'CREATE') {
        return exists.length > 0 ? 'A service category with this key already exists' : null;
      }
      return exists.length === 0 ? 'This service category does not exist' : null;
    }
    const known = await manager.query<unknown[]>(`SELECT 1 FROM platform_settings WHERE key = $1`, [
      proposal.payload.key,
    ]);
    return known.length === 0 ? 'This setting does not exist' : null;
  }

  /** Applies an approved change. Runs inside the approval's transaction, so it is all or nothing. */
  private async apply(tx: EntityManager, proposal: Proposal): Promise<void> {
    if (proposal.target === 'ZONE') {
      if (proposal.action === 'CREATE') {
        await tx.query(`INSERT INTO service_zones (name) VALUES ($1)`, [proposal.payload.name]);
        return;
      }
      const { id, name, status } = proposal.payload;
      await tx.query(
        `UPDATE service_zones
            SET name = COALESCE($2, name), status = COALESCE($3, status), updated_at = now()
          WHERE id = $1`,
        [id, name ?? null, status ?? null],
      );
      return;
    }
    if (proposal.target === 'CATEGORY') {
      if (proposal.action === 'CREATE') {
        const { key, name, description, sortOrder } = proposal.payload;
        await tx.query(
          `INSERT INTO service_categories (code, name, description, sort_order) VALUES ($1, $2, $3, $4)`,
          [key, name, description, sortOrder],
        );
        return;
      }
      const { key, name, description, isActive, sortOrder } = proposal.payload;
      await tx.query(
        `UPDATE service_categories
            SET name = COALESCE($2, name), description = COALESCE($3, description),
                is_active = COALESCE($4, is_active), sort_order = COALESCE($5, sort_order)
          WHERE code = $1`,
        [key, name ?? null, description ?? null, isActive ?? null, sortOrder ?? null],
      );
      return;
    }
    // An approved value carries a sign-off reference, so it stops being a placeholder.
    await tx.query(
      `UPDATE platform_settings SET value = $2::jsonb, is_placeholder = false, updated_at = now() WHERE key = $1`,
      [proposal.payload.key, JSON.stringify(proposal.payload.value)],
    );
  }

  private async load(manager: EntityManager, id: string): Promise<ChangeRequestResponse> {
    const [row] = await manager.query<RequestRow[]>(`${REQUEST_SELECT} WHERE r.id = $1`, [id]);
    return toResponse(row);
  }
}

const toResponse = (row: RequestRow): ChangeRequestResponse => ({
  id: row.id,
  target: row.target,
  action: row.action,
  subject: subjectOf({ target: row.target, payload: row.payload } as Pick<
    Proposal,
    'target' | 'payload'
  >),
  payload: row.payload,
  reason: row.reason,
  signOffReference: row.sign_off_reference,
  status: row.status,
  proposedByUserId: row.proposed_by,
  proposedByName: row.proposed_by_name,
  proposedAt: new Date(row.proposed_at).toISOString(),
  decidedByUserId: row.decided_by,
  decidedByName: row.decided_by_name,
  decidedAt: row.decided_at ? new Date(row.decided_at).toISOString() : null,
  decisionReason: row.decision_reason,
});
