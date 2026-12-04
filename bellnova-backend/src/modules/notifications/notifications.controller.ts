import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { DataSource } from 'typeorm';
import {
  Authenticated,
  CurrentPrincipal,
  RequirePlatformPermission,
} from '../access-control/access.decorators';
import type { AuthPrincipal } from '../access-control/access.types';
import { EventProcessorService } from './event-processor.service';
import { OutboxItemResponse, TemplateResponse, TestSendResponse } from './notifications.dto';
import { NotificationsService } from './notifications.service';
import {
  type Channel,
  CHANNELS,
  type Language,
  LANGUAGES,
  NOTIFICATION_EVENTS,
  type NotificationEvent,
} from './templates';

class InboxQuery {
  @ApiPropertyOptional({ default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 50;
  @ApiPropertyOptional({ description: 'Return items created before this ISO timestamp' })
  @IsOptional()
  @IsISO8601()
  before?: string;
}

class LanguageDto {
  @ApiProperty({ enum: LANGUAGES }) @IsIn(LANGUAGES) language!: Language;
}

class DeviceDto {
  @ApiProperty({ enum: ['ANDROID', 'IOS', 'WEB'] }) @IsIn(['ANDROID', 'IOS', 'WEB']) platform!:
    'ANDROID' | 'IOS' | 'WEB';
  @ApiProperty() @Matches(/^[A-Za-z0-9:_\-.]{20,512}$/) token!: string;
}

class RemoveDeviceDto {
  @ApiProperty() @Matches(/^[A-Za-z0-9:_\-.]{20,512}$/) token!: string;
}

class TemplateDto {
  @ApiProperty({ enum: NOTIFICATION_EVENTS }) @IsIn(NOTIFICATION_EVENTS) event!: NotificationEvent;
  @ApiProperty({ enum: CHANNELS }) @IsIn(CHANNELS) channel!: Channel;
  @ApiProperty({ enum: LANGUAGES }) @IsIn(LANGUAGES) language!: Language;

  @ApiPropertyOptional({ description: 'Required for PUSH and IN_APP' })
  @ValidateIf((o: TemplateDto) => o.channel !== 'SMS')
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  title?: string;

  @ApiProperty({ example: 'Booking {{reference}} received.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  body!: string;

  @ApiProperty({ description: 'Why this version is saved. Stored in the audit log.' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

class ActivateTemplateDto {
  @ApiProperty({ description: 'Why this version goes live. Stored in the audit log.' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

class OutboxQuery {
  @ApiPropertyOptional() @IsOptional() @IsUUID() bookingId?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsIn(['QUEUED', 'SENT', 'FAILED', 'SKIPPED'])
  status?: string;
  @ApiPropertyOptional({ enum: CHANNELS }) @IsOptional() @IsIn(CHANNELS) channel?: Channel;
  @ApiPropertyOptional({ default: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit: number = 100;
}

class ProcessDto {
  @ApiPropertyOptional() @IsOptional() includeReminders?: boolean;
}

/** In-app inbox, language preference and push devices of the signed-in user. */
@ApiTags('Notifications')
@ApiBearerAuth()
@Controller()
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('notifications')
  @Authenticated()
  @ApiOperation({ summary: 'My in-app notifications (newest first) and unread count' })
  inbox(@CurrentPrincipal() principal: AuthPrincipal, @Query() query: InboxQuery) {
    return this.notifications.inbox(principal.userId, query.limit, query.before);
  }

  @Post('notifications/read-all')
  @Authenticated()
  @HttpCode(HttpStatus.OK)
  async readAll(@CurrentPrincipal() principal: AuthPrincipal) {
    return { updated: await this.notifications.markAllRead(principal.userId) };
  }

  @Post('notifications/:id/read')
  @Authenticated()
  @HttpCode(HttpStatus.NO_CONTENT)
  async read(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    await this.notifications.markRead(principal.userId, id);
  }

  @Put('users/me/language')
  @Authenticated()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Preferred language for notifications (English fallback)' })
  async language(@CurrentPrincipal() principal: AuthPrincipal, @Body() body: LanguageDto) {
    await this.notifications.setLanguage(principal.userId, body.language);
  }

  @Post('devices')
  @Authenticated()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Register this device for push notifications' })
  async register(@CurrentPrincipal() principal: AuthPrincipal, @Body() body: DeviceDto) {
    await this.notifications.registerDevice(principal.userId, body.platform, body.token);
  }

  @Delete('devices')
  @Authenticated()
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@CurrentPrincipal() principal: AuthPrincipal, @Body() body: RemoveDeviceDto) {
    await this.notifications.removeDevice(principal.userId, body.token);
  }
}

/** Template management and the communication log (Super Admin). */
@ApiTags('Notifications (admin)')
@ApiBearerAuth()
@Controller('admin')
export class NotificationsAdminController {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly notifications: NotificationsService,
    private readonly processor: EventProcessorService,
  ) {}

  @Get('notification-templates')
  @RequirePlatformPermission('platform.notifications.manage')
  @ApiOperation({ summary: 'Templates by event, channel and language, with versions (E3.26)' })
  @ApiOkResponse({ type: [TemplateResponse] })
  templates(): Promise<TemplateResponse[]> {
    return this.notifications.listTemplates() as unknown as Promise<TemplateResponse[]>;
  }

  @Post('notification-templates')
  @RequirePlatformPermission('platform.notifications.manage')
  @ApiOperation({
    summary: 'Create a DRAFT template version for SMS, push, in-app or email (E3.27)',
  })
  @ApiCreatedResponse({ type: TemplateResponse })
  createTemplate(@CurrentPrincipal() principal: AuthPrincipal, @Body() body: TemplateDto) {
    return this.notifications.createTemplate(
      { ...body, title: body.title ?? null, reason: body.reason.trim() },
      principal.userId,
    );
  }

  @Post('notification-templates/:id/activate')
  @RequirePlatformPermission('platform.notifications.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Make a template version the active one (E3.28)' })
  @ApiOkResponse({ type: TemplateResponse })
  activate(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: ActivateTemplateDto,
  ) {
    return this.notifications.activateTemplate(id, principal.userId, body.reason.trim());
  }

  @Post('notification-templates/:id/test')
  @RequirePlatformPermission('platform.notifications.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Render a template with sample data and send it to the caller through the channel adapter (E3.29)',
  })
  @ApiOkResponse({ type: TestSendResponse })
  testSend(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<TestSendResponse> {
    return this.notifications.sendTest(id, principal.userId);
  }

  @Get('notifications')
  @RequirePlatformPermission('platform.notifications.manage')
  @ApiOperation({ summary: 'Communication log / outbox (E3.30)' })
  @ApiOkResponse({ type: [OutboxItemResponse] })
  async outbox(@Query() query: OutboxQuery): Promise<OutboxItemResponse[]> {
    const params: unknown[] = [];
    const where: string[] = [];
    if (query.bookingId) {
      params.push(query.bookingId);
      where.push(`booking_id = $${params.length}`);
    }
    if (query.status) {
      params.push(query.status);
      where.push(`status = $${params.length}`);
    }
    if (query.channel) {
      params.push(query.channel);
      where.push(`channel = $${params.length}`);
    }
    params.push(query.limit);
    return this.dataSource.query<OutboxItemResponse[]>(
      `SELECT id, event_code AS "event", recipient_user_id AS "recipientUserId", channel, language, title, body,
              status, attempts, last_error AS "lastError", provider, booking_id AS "bookingId",
              dedupe_key LIKE 'test:%' AS "isTest",
              created_at AS "createdAt", sent_at AS "sentAt"
         FROM notifications ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY created_at DESC LIMIT $${params.length}`,
      params,
    );
  }

  @Post('notifications/process')
  @RequirePlatformPermission('platform.notifications.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Process pending events now (also runs on a timer)' })
  process(@Body() body: ProcessDto) {
    return this.processor.processOnce({ includeReminders: body.includeReminders === true });
  }
}
