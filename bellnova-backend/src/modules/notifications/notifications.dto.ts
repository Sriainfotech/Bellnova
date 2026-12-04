import { ApiProperty } from '@nestjs/swagger';
import { CHANNELS, LANGUAGES, NOTIFICATION_EVENTS } from './templates';

const TEMPLATE_STATUSES = ['DRAFT', 'ACTIVE', 'RETIRED'];
const OUTBOX_STATUSES = ['QUEUED', 'SENT', 'FAILED', 'SKIPPED'];

/** One version of a template (`GET /admin/notification-templates`). */
export class TemplateResponse {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: NOTIFICATION_EVENTS }) eventCode!: string;
  @ApiProperty({ enum: CHANNELS }) channel!: string;
  @ApiProperty({ enum: LANGUAGES }) language!: string;
  @ApiProperty() version!: number;
  @ApiProperty({ nullable: true, type: String }) title!: string | null;
  @ApiProperty() body!: string;
  @ApiProperty({ enum: TEMPLATE_STATUSES }) status!: string;
  @ApiProperty({ nullable: true, type: String }) createdByUserId!: string | null;
  @ApiProperty({ nullable: true, type: String }) activatedByUserId!: string | null;
  @ApiProperty({ nullable: true, type: String }) activatedAt!: string | null;
  @ApiProperty() createdAt!: string;
}

/** One row of the communication log. */
export class OutboxItemResponse {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: NOTIFICATION_EVENTS }) event!: string;
  @ApiProperty() recipientUserId!: string;
  @ApiProperty({ enum: CHANNELS }) channel!: string;
  @ApiProperty({ enum: LANGUAGES }) language!: string;
  @ApiProperty({ nullable: true, type: String }) title!: string | null;
  @ApiProperty() body!: string;
  @ApiProperty({ enum: OUTBOX_STATUSES }) status!: string;
  @ApiProperty() attempts!: number;
  @ApiProperty({ nullable: true, type: String }) lastError!: string | null;
  @ApiProperty({ nullable: true, type: String }) provider!: string | null;
  @ApiProperty({ nullable: true, type: String }) bookingId!: string | null;
  @ApiProperty({ description: 'A message sent from the template editor, not a real event' })
  isTest!: boolean;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ nullable: true, type: String }) sentAt!: string | null;
}

export class RenderedTemplate {
  @ApiProperty({ nullable: true, type: String }) title!: string | null;
  @ApiProperty() body!: string;
}

export class TestSendResponse {
  @ApiProperty() notificationId!: string;
  @ApiProperty({ enum: CHANNELS }) channel!: string;
  @ApiProperty({ type: RenderedTemplate, description: 'The template filled in with sample data' })
  rendered!: RenderedTemplate;
  @ApiProperty({ enum: OUTBOX_STATUSES }) status!: string;
  @ApiProperty({
    enum: ['mock', 'live', 'not_configured'],
    description: 'mock = a development adapter that only records; not_configured = no provider',
  })
  adapterMode!: string;
  @ApiProperty({ nullable: true, type: String, description: 'Why it was skipped or failed' })
  note!: string | null;
}
