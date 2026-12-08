import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { canOpenView, parseRange, SCREEN_ID_TO_VIEW, type ScreenViewKey } from './analytics-rules';
import type { SaveViewRequest, SavedViewResponse } from './dto/analytics.dto';
import type { Caller } from './analytics.service';

/** A person may keep this many saved views (P6-D9). */
export const MAX_SAVED_VIEWS = 50;

interface Row {
  id: string;
  user_id: string;
  screen_id: string;
  name: string;
  filters: { range: string; zone?: string | null };
  shared: boolean;
  created_at: Date;
}

/** Saved views (E6.08, E6.09): a screen with its range and zone, kept by a person and optionally shared. */
@Injectable()
export class SavedViewsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  /** The caller's own views, and shared views of screens the caller may open. Newest first. */
  async list(caller: Caller): Promise<SavedViewResponse[]> {
    const rows = await this.dataSource.query<Row[]>(
      `SELECT id, user_id, screen_id, name, filters, shared, created_at
         FROM analytics_saved_views
        WHERE user_id = $1 OR shared
        ORDER BY created_at DESC, id`,
      [caller.userId],
    );
    return rows
      .filter((r) => {
        if (r.user_id === caller.userId) return true;
        const view = SCREEN_ID_TO_VIEW[r.screen_id];
        return view !== undefined && canOpenView(view, caller.roles, caller.permissions);
      })
      .map((r) => ({
        id: r.id,
        screenId: r.screen_id,
        name: r.name,
        filters: { range: r.filters.range, zone: r.filters.zone ?? null },
        shared: r.shared,
        mine: r.user_id === caller.userId,
        createdAt: r.created_at.toISOString(),
      }));
  }

  async save(caller: Caller, body: SaveViewRequest): Promise<SavedViewResponse> {
    const view: ScreenViewKey | undefined = SCREEN_ID_TO_VIEW[body.screenId];
    if (view === undefined) throw new BadRequestException('That is not an analytics screen');
    if (!canOpenView(view, caller.roles, caller.permissions)) {
      throw new ForbiddenException('Your role does not include this analytics view');
    }
    const name = body.name.trim();
    if (name.length === 0) throw new BadRequestException('Give the view a name');
    if (parseRange(body.filters.range) === null)
      throw new BadRequestException('range must be 7d, 30d or 90d');
    if (body.filters.zone) {
      const [zone] = await this.dataSource.query<unknown[]>(
        `SELECT 1 FROM service_zones WHERE id = $1`,
        [body.filters.zone],
      );
      if (!zone) throw new BadRequestException('That zone does not exist');
    }
    const [{ n }] = await this.dataSource.query<{ n: number }[]>(
      `SELECT count(*)::int AS n FROM analytics_saved_views WHERE user_id = $1`,
      [caller.userId],
    );
    if (Number(n) >= MAX_SAVED_VIEWS) {
      throw new BadRequestException(`You can keep at most ${MAX_SAVED_VIEWS} saved views`);
    }
    const filters = { range: body.filters.range, zone: body.filters.zone ?? null };
    const [row] = await this.dataSource.query<Row[]>(
      `INSERT INTO analytics_saved_views (user_id, screen_id, name, filters, shared)
       VALUES ($1, $2, $3, $4::jsonb, $5)
       RETURNING id, user_id, screen_id, name, filters, shared, created_at`,
      [caller.userId, body.screenId, name, JSON.stringify(filters), body.shared === true],
    );
    await this.audit.record({
      action: 'analytics.view_saved',
      entityType: 'analytics_saved_view',
      entityId: row.id,
      actorUserId: caller.userId,
      metadata: { screenId: body.screenId, range: filters.range, shared: row.shared },
    });
    return {
      id: row.id,
      screenId: row.screen_id,
      name: row.name,
      filters,
      shared: row.shared,
      mine: true,
      createdAt: row.created_at.toISOString(),
    };
  }
}
