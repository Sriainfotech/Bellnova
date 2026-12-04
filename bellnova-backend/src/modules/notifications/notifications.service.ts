import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager, In, IsNull, LessThan } from 'typeorm';
import type { AppConfigService } from '../../config/config.helpers';
import { AuditService } from '../audit/audit.service';
import { RealtimeService } from '../realtime/realtime.service';
import {
  DeviceToken,
  Notification,
  type NotificationStatus,
  NotificationTemplate,
} from './notifications.entities';
import {
  EMAIL_PROVIDER,
  type EmailProvider,
  PUSH_PROVIDER,
  type PushProvider,
  SMS_PROVIDER,
  type SmsProvider,
} from './providers';
import {
  type Channel,
  type Language,
  LANGUAGES,
  type NotificationEvent,
  render,
  SAMPLE_VARIABLES,
  validateTemplate,
} from './templates';

export interface TestSendResult {
  notificationId: string;
  channel: Channel;
  rendered: { title: string | null; body: string };
  status: NotificationStatus;
  adapterMode: 'mock' | 'live' | 'not_configured';
  note: string | null;
}

export interface NotifyRequest {
  event: NotificationEvent;
  recipientUserIds: string[];
  variables: Partial<Record<string, string>>;
  bookingId: string | null;
  /** Identifies the source event, e.g. "history:123"; part of the dedupe key. */
  sourceKey: string;
}

/**
 * Creates, delivers and serves notifications (MILESTONE_5_PLAN §2).
 * Creation happens inside the caller's transaction; delivery happens after
 * commit and is retried on failure.
 */
@Injectable()
export class NotificationsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ConfigService) private readonly config: AppConfigService,
    @Inject(SMS_PROVIDER) private readonly sms: SmsProvider | null,
    @Inject(PUSH_PROVIDER) private readonly push: PushProvider | null,
    @Inject(EMAIL_PROVIDER) private readonly email: EmailProvider | null,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditService,
  ) {}

  // ---------------------------------------------------------------------------
  // Creation
  // ---------------------------------------------------------------------------

  /** Renders and queues one message per recipient and ACTIVE channel. Returns new IDs. */
  async create(tx: EntityManager, request: NotifyRequest): Promise<string[]> {
    const recipients = [...new Set(request.recipientUserIds)].filter(Boolean);
    if (recipients.length === 0) return [];
    const templates = await tx
      .getRepository(NotificationTemplate)
      .find({ where: { eventCode: request.event, status: 'ACTIVE' } });
    if (templates.length === 0) return [];

    const languages = await tx.query<{ id: string; preferred_language: Language }[]>(
      'SELECT id, preferred_language FROM users WHERE id = ANY($1::uuid[])',
      [recipients],
    );
    const created: string[] = [];
    for (const userId of recipients) {
      const language = languages.find((l) => l.id === userId)?.preferred_language ?? 'en';
      for (const channel of new Set(templates.map((t) => t.channel))) {
        const template =
          templates.find((t) => t.channel === channel && t.language === language) ??
          templates.find((t) => t.channel === channel && t.language === 'en');
        if (!template) continue;
        const rows = await tx.query<{ id: string }[]>(
          `INSERT INTO notifications (event_code, recipient_user_id, channel, language, template_id,
             title, body, booking_id, dedupe_key)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`,
          [
            request.event,
            userId,
            channel,
            template.language,
            template.id,
            template.title ? render(template.title, request.variables) : null,
            render(template.body, request.variables),
            request.bookingId,
            `${request.sourceKey}:${request.event}:${userId}:${channel}`.slice(0, 200),
          ],
        );
        created.push(...rows.map((r) => r.id));
      }
    }
    return created;
  }

  // ---------------------------------------------------------------------------
  // Delivery
  // ---------------------------------------------------------------------------

  /** Delivers the given notifications, or every pending/failed one with attempts left. */
  async deliver(ids?: string[]): Promise<void> {
    const maxAttempts = this.config.get('NOTIFICATIONS_MAX_ATTEMPTS', { infer: true });
    const pending = await this.dataSource.getRepository(Notification).find({
      where: ids
        ? { id: In(ids), status: In(['QUEUED', 'FAILED']) }
        : { status: In(['QUEUED', 'FAILED']), attempts: LessThan(maxAttempts) },
      order: { createdAt: 'ASC' },
      take: ids ? undefined : 200,
    });
    for (const n of pending) await this.deliverOne(n);
  }

  private async deliverOne(n: Notification): Promise<void> {
    const repo = this.dataSource.getRepository(Notification);
    const done = (
      status: 'SENT' | 'SKIPPED',
      provider: string | null,
      messageId: string | null,
      note: string | null,
    ) =>
      repo.update(
        { id: n.id },
        {
          status,
          provider,
          providerMessageId: messageId,
          lastError: note,
          sentAt: status === 'SENT' ? new Date() : null,
          attempts: n.attempts + 1,
        },
      );
    try {
      if (n.channel === 'IN_APP') {
        await done('SENT', 'in-app', null, null);
        this.realtime.toUser(n.recipientUserId, 'notification', this.inboxView(n));
        return;
      }
      if (n.channel === 'SMS') {
        if (!this.sms)
          return void (await done('SKIPPED', null, null, 'No SMS provider configured'));
        const [user] = await this.dataSource.query<{ phone_e164: string }[]>(
          'SELECT phone_e164 FROM users WHERE id = $1',
          [n.recipientUserId],
        );
        const result = await this.sms.send(user.phone_e164, n.body);
        return void (await done('SENT', result.provider, result.providerMessageId, null));
      }
      if (n.channel === 'EMAIL') {
        if (!this.email)
          return void (await done('SKIPPED', null, null, 'No email provider configured'));
        const result = await this.email.send(n.recipientUserId, {
          subject: n.title ?? '',
          text: n.body,
        });
        return void (await done('SENT', result.provider, result.providerMessageId, null));
      }
      if (!this.push)
        return void (await done('SKIPPED', null, null, 'No push provider configured'));
      const tokens = await this.dataSource
        .getRepository(DeviceToken)
        .find({ where: { userId: n.recipientUserId } });
      if (tokens.length === 0)
        return void (await done('SKIPPED', null, null, 'No registered device'));
      const result = await this.push.send(tokens, {
        title: n.title ?? '',
        body: n.body,
        data: { event: n.eventCode, bookingId: n.bookingId ?? '', notificationId: n.id },
      });
      await done('SENT', result.provider, result.providerMessageId, null);
    } catch (error) {
      // Error text from providers never contains the message body or phone number.
      await repo.update(
        { id: n.id },
        {
          status: 'FAILED',
          attempts: n.attempts + 1,
          lastError: (error instanceof Error ? error.message : 'Delivery failed').slice(0, 300),
        },
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Inbox, preferences, devices
  // ---------------------------------------------------------------------------

  async inbox(userId: string, limit: number, before?: string) {
    const where = {
      recipientUserId: userId,
      channel: 'IN_APP' as const,
      ...(before ? { createdAt: LessThan(new Date(before)) } : {}),
    };
    const [items, unread] = await Promise.all([
      this.dataSource
        .getRepository(Notification)
        .find({ where, order: { createdAt: 'DESC' }, take: limit }),
      this.dataSource
        .getRepository(Notification)
        .count({ where: { recipientUserId: userId, channel: 'IN_APP', readAt: IsNull() } }),
    ]);
    return { unread, items: items.map((n) => this.inboxView(n)) };
  }

  inboxView(
    n: Pick<
      Notification,
      'id' | 'eventCode' | 'title' | 'body' | 'bookingId' | 'createdAt' | 'readAt'
    >,
  ) {
    return {
      id: n.id,
      event: n.eventCode,
      title: n.title,
      body: n.body,
      bookingId: n.bookingId,
      createdAt: n.createdAt.toISOString(),
      readAt: n.readAt?.toISOString() ?? null,
    };
  }

  async markRead(userId: string, id: string): Promise<void> {
    const result = await this.dataSource
      .getRepository(Notification)
      .update(
        { id, recipientUserId: userId, channel: 'IN_APP', readAt: IsNull() },
        { readAt: new Date() },
      );
    if (!result.affected) {
      const exists = await this.dataSource
        .getRepository(Notification)
        .exists({ where: { id, recipientUserId: userId, channel: 'IN_APP' } });
      if (!exists) throw new NotFoundException('Notification not found');
    }
  }

  async markAllRead(userId: string): Promise<number> {
    const result = await this.dataSource
      .getRepository(Notification)
      .update(
        { recipientUserId: userId, channel: 'IN_APP', readAt: IsNull() },
        { readAt: new Date() },
      );
    return result.affected ?? 0;
  }

  async setLanguage(userId: string, language: Language): Promise<void> {
    if (!LANGUAGES.includes(language)) throw new BadRequestException('Unsupported language');
    await this.dataSource.query('UPDATE users SET preferred_language = $2 WHERE id = $1', [
      userId,
      language,
    ]);
  }

  /** Registers (or re-assigns to this user) a push token. */
  async registerDevice(
    userId: string,
    platform: DeviceToken['platform'],
    token: string,
  ): Promise<void> {
    await this.dataSource.query(
      `INSERT INTO device_tokens (user_id, platform, token) VALUES ($1, $2, $3)
       ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, last_seen_at = now()`,
      [userId, platform, token],
    );
  }

  async removeDevice(userId: string, token: string): Promise<void> {
    await this.dataSource.getRepository(DeviceToken).delete({ userId, token });
  }

  // ---------------------------------------------------------------------------
  // Templates (admin)
  // ---------------------------------------------------------------------------

  listTemplates() {
    return this.dataSource.getRepository(NotificationTemplate).find({
      order: { eventCode: 'ASC', channel: 'ASC', language: 'ASC', version: 'DESC' },
    });
  }

  async createTemplate(
    input: {
      event: NotificationEvent;
      channel: Channel;
      language: Language;
      title: string | null;
      body: string;
      reason: string;
    },
    actorUserId: string,
  ): Promise<NotificationTemplate> {
    const problems = validateTemplate(input.event, input.channel, input.body, input.title);
    if (problems.length > 0)
      throw new BadRequestException({ message: 'Invalid template', details: problems });
    return this.dataSource.transaction(async (tx) => {
      const [{ next }] = await tx.query<{ next: number }[]>(
        `SELECT COALESCE(max(version), 0) + 1 AS next FROM notification_templates
          WHERE event_code = $1 AND channel = $2 AND language = $3`,
        [input.event, input.channel, input.language],
      );
      const repo = tx.getRepository(NotificationTemplate);
      const template = await repo.save(
        repo.create({
          eventCode: input.event,
          channel: input.channel,
          language: input.language,
          version: Number(next),
          title: input.title,
          body: input.body,
          status: 'DRAFT',
          createdByUserId: actorUserId,
        }),
      );
      await this.audit.record(
        {
          action: 'notification_template.created',
          entityType: 'notification_template',
          entityId: template.id,
          actorUserId,
          reason: input.reason,
          metadata: {
            event: input.event,
            channel: input.channel,
            language: input.language,
            version: template.version,
          },
        },
        tx,
      );
      return template;
    });
  }

  /**
   * Renders a template (any status) with sample data and sends it to the caller through the channel's adapter
   * (E3.29). It goes through the normal outbox, so it is recorded like any message and is marked as a test there
   * (dedupe key "test:..."). With no adapter configured the outbox row is SKIPPED and says why.
   */
  async sendTest(id: string, actorUserId: string): Promise<TestSendResult> {
    const template = await this.dataSource
      .getRepository(NotificationTemplate)
      .findOne({ where: { id } });
    if (!template) throw new NotFoundException('Template not found');

    const rendered = {
      title: template.title ? render(template.title, SAMPLE_VARIABLES) : null,
      body: render(template.body, SAMPLE_VARIABLES),
    };
    const notificationId = await this.dataSource.transaction(async (tx) => {
      const [row] = await tx.query<{ id: string }[]>(
        `INSERT INTO notifications (event_code, recipient_user_id, channel, language, template_id,
           title, body, dedupe_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [
          template.eventCode,
          actorUserId,
          template.channel,
          template.language,
          template.id,
          rendered.title,
          rendered.body,
          `test:${randomUUID()}`,
        ],
      );
      await this.audit.record(
        {
          action: 'notification_template.test_sent',
          entityType: 'notification_template',
          entityId: template.id,
          actorUserId,
          reason: 'Test message to the caller from the template editor',
          metadata: {
            event: template.eventCode,
            channel: template.channel,
            version: template.version,
          },
        },
        tx,
      );
      return row.id;
    });
    await this.deliver([notificationId]);
    const [sent] = await this.dataSource.query<
      { status: NotificationStatus; provider: string | null; last_error: string | null }[]
    >('SELECT status, provider, last_error FROM notifications WHERE id = $1', [notificationId]);
    return {
      notificationId,
      channel: template.channel,
      rendered,
      status: sent.status,
      adapterMode: this.adapterMode(template.channel),
      note: sent.last_error,
    };
  }

  /** mock = a development adapter that only records; live = a real provider; not_configured = none. */
  private adapterMode(channel: Channel): 'mock' | 'live' | 'not_configured' {
    if (channel === 'IN_APP') return 'live';
    const adapter = { SMS: this.sms, PUSH: this.push, EMAIL: this.email }[channel];
    if (!adapter) return 'not_configured';
    return adapter.name === 'dev-outbox' ? 'mock' : 'live';
  }

  async activateTemplate(
    id: string,
    actorUserId: string,
    reason: string,
  ): Promise<NotificationTemplate> {
    return this.dataSource.transaction(async (tx) => {
      const repo = tx.getRepository(NotificationTemplate);
      const template = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!template) throw new NotFoundException('Template not found');
      if (template.status !== 'DRAFT')
        throw new ConflictException(`Template is already ${template.status}`);
      await repo.update(
        {
          eventCode: template.eventCode,
          channel: template.channel,
          language: template.language,
          status: 'ACTIVE',
        },
        { status: 'RETIRED' },
      );
      template.status = 'ACTIVE';
      template.activatedAt = new Date();
      template.activatedByUserId = actorUserId;
      await repo.save(template);
      await this.audit.record(
        {
          action: 'notification_template.activated',
          entityType: 'notification_template',
          entityId: id,
          actorUserId,
          reason,
        },
        tx,
      );
      return template;
    });
  }
}
