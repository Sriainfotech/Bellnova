import { ApiProperty } from '@nestjs/swagger';

const SUBJECTS = ['PARTNER', 'VEHICLE', 'CREW'];

export class ExpiringDocumentResponse {
  @ApiProperty() documentId!: string;
  @ApiProperty() organizationId!: string;
  @ApiProperty() organizationName!: string;
  @ApiProperty({ enum: SUBJECTS }) subjectType!: string;
  @ApiProperty() subjectId!: string;
  @ApiProperty() documentType!: string;
  @ApiProperty({ example: '2026-12-31' }) expiryDate!: string;
  @ApiProperty({ description: 'Days until the date; negative once it has passed' })
  daysRemaining!: number;
}

export class RenewalResponse {
  @ApiProperty() documentId!: string;
  @ApiProperty() organizationId!: string;
  @ApiProperty() organizationName!: string;
  @ApiProperty({ enum: SUBJECTS }) subjectType!: string;
  @ApiProperty() subjectId!: string;
  @ApiProperty() documentType!: string;
  @ApiProperty({ example: '2026-12-31', description: 'Expiry of the document in force today' })
  currentExpiry!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Expiry of the renewal, when it has one',
  })
  renewalExpiry!: string | null;
  @ApiProperty() submittedAt!: string;
}

/** One run of a scheduled job (`job_runs`). */
export class JobRunResponse {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'compliance.expiry-sweep' }) jobKey!: string;
  @ApiProperty({ enum: ['SCHEDULED', 'MANUAL'] }) trigger!: string;
  @ApiProperty({ enum: ['RUNNING', 'COMPLETED', 'FAILED', 'SKIPPED'] }) outcome!: string;
  @ApiProperty() startedAt!: string;
  @ApiProperty({ nullable: true, type: String }) finishedAt!: string | null;
  @ApiProperty({
    nullable: true,
    type: Object,
    description:
      'Counts and dates (evaluatedOn, expiredSubjects, eligibilityChanges) or the reason',
  })
  summary!: Record<string, string | number | boolean | null> | null;
}

export class SweptSubject {
  @ApiProperty({ enum: SUBJECTS }) subjectType!: string;
  @ApiProperty() subjectId!: string;
  @ApiProperty() organizationId!: string;
}

export class SweepResponse {
  @ApiProperty({ example: '2026-12-04' }) today!: string;
  @ApiProperty({ type: [SweptSubject], description: 'Resources moved to EXPIRED by this run' })
  expired!: SweptSubject[];
  @ApiProperty({ description: 'True when another instance was already running the sweep' })
  skipped!: boolean;
  @ApiProperty({ type: JobRunResponse }) run!: JobRunResponse;
}
