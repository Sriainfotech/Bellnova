import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';
import type { Channel, Language, NotificationEvent } from './templates';

@Entity({ name: 'notification_templates' })
export class NotificationTemplate {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'event_code', type: 'varchar', length: 40 }) eventCode!: NotificationEvent;
  @Column({ type: 'varchar', length: 10 }) channel!: Channel;
  @Column({ type: 'varchar', length: 5 }) language!: Language;
  @Column({ type: 'integer' }) version!: number;
  @Column({ type: 'varchar', length: 120, nullable: true }) title!: string | null;
  @Column({ type: 'varchar', length: 1000 }) body!: string;
  @Column({ type: 'varchar', length: 16, default: 'DRAFT' }) status!:
    'DRAFT' | 'ACTIVE' | 'RETIRED';
  @Column({ name: 'created_by_user_id', type: 'uuid', nullable: true }) createdByUserId!:
    string | null;
  @Column({ name: 'activated_by_user_id', type: 'uuid', nullable: true })
  activatedByUserId!: string | null;
  @Column({ name: 'activated_at', type: 'timestamptz', nullable: true }) activatedAt!: Date | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

export type NotificationStatus = 'QUEUED' | 'SENT' | 'FAILED' | 'SKIPPED';

@Entity({ name: 'notifications' })
export class Notification {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'event_code', type: 'varchar', length: 40 }) eventCode!: NotificationEvent;
  @Column({ name: 'recipient_user_id', type: 'uuid' }) recipientUserId!: string;
  @Column({ type: 'varchar', length: 10 }) channel!: Channel;
  @Column({ type: 'varchar', length: 5 }) language!: Language;
  @Column({ name: 'template_id', type: 'uuid' }) templateId!: string;
  @Column({ type: 'varchar', length: 120, nullable: true }) title!: string | null;
  @Column({ type: 'varchar', length: 1000 }) body!: string;
  @Column({ type: 'varchar', length: 16, default: 'QUEUED' }) status!: NotificationStatus;
  @Column({ type: 'integer', default: 0 }) attempts!: number;
  @Column({ name: 'last_error', type: 'varchar', length: 300, nullable: true }) lastError!:
    string | null;
  @Column({ type: 'varchar', length: 30, nullable: true }) provider!: string | null;
  @Column({ name: 'provider_message_id', type: 'varchar', length: 100, nullable: true })
  providerMessageId!: string | null;
  @Column({ name: 'booking_id', type: 'uuid', nullable: true }) bookingId!: string | null;
  @Column({ name: 'dedupe_key', type: 'varchar', length: 200 }) dedupeKey!: string;
  @Column({ name: 'read_at', type: 'timestamptz', nullable: true }) readAt!: Date | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @Column({ name: 'sent_at', type: 'timestamptz', nullable: true }) sentAt!: Date | null;
}

@Entity({ name: 'device_tokens' })
export class DeviceToken {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'user_id', type: 'uuid' }) userId!: string;
  @Column({ type: 'varchar', length: 10 }) platform!: 'ANDROID' | 'IOS' | 'WEB';
  @Column({ type: 'varchar', length: 512 }) token!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
  @Column({ name: 'last_seen_at', type: 'timestamptz' }) lastSeenAt!: Date;
}

export const NOTIFICATION_ENTITIES = [NotificationTemplate, Notification, DeviceToken];
