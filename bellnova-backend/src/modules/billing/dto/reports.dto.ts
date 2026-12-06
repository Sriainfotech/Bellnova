import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, Matches } from 'class-validator';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export const REPORT_KEYS = ['gst', 'revenue-by-category', 'partner-payables', 'payment-failures'];

export class ReportQuery {
  @ApiProperty({ example: '2026-11-01', description: 'First day of the period (inclusive).' })
  @Matches(DATE_ONLY)
  from!: string;

  @ApiProperty({ example: '2026-11-30', description: 'Last day of the period (inclusive).' })
  @Matches(DATE_ONLY)
  to!: string;

  @ApiPropertyOptional({
    enum: ['json', 'csv'],
    default: 'json',
    description: 'json returns the report as data; csv returns an RFC 4180 file.',
  })
  @IsOptional()
  @IsIn(['json', 'csv'])
  format?: string;
}

export class ReportInfoResponse {
  @ApiProperty({ example: 'gst' }) key!: string;
  @ApiProperty({ example: 'GST summary' }) title!: string;
  @ApiProperty() description!: string;
}

export class ReportColumnResponse {
  @ApiProperty({ example: 'tax_paise' }) key!: string;
  @ApiProperty({ example: 'Tax' }) label!: string;
  @ApiProperty({ example: 'paise', description: 'text, date, count or paise (whole paise).' })
  kind!: string;
}

export class ReportResponse {
  @ApiProperty() key!: string;
  @ApiProperty() title!: string;
  @ApiProperty() from!: string;
  @ApiProperty() to!: string;
  @ApiProperty() generatedAt!: string;
  @ApiProperty({
    description:
      'True when the figures rest on values nobody has signed off yet (a placeholder tariff is published).',
  })
  placeholder!: boolean;
  @ApiProperty({ type: [ReportColumnResponse] }) columns!: ReportColumnResponse[];
  @ApiProperty({
    type: 'array',
    items: { type: 'object', additionalProperties: true },
    description: 'One object per row, keyed by column key.',
  })
  rows!: Record<string, string | number | null>[];
  @ApiProperty({ description: 'False when the row limit cut the report short.' })
  complete!: boolean;
}
