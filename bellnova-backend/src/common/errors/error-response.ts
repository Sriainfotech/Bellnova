import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Standard error body returned by every API endpoint.
 * Documented in docs/api/API_CONVENTIONS.md.
 */
export class ErrorResponse {
  @ApiProperty({ example: 400 })
  statusCode!: number;

  @ApiProperty({ example: 'BAD_REQUEST', description: 'Stable, machine-readable error code' })
  error!: string;

  @ApiProperty({ example: 'Request validation failed' })
  message!: string;

  @ApiPropertyOptional({
    type: [String],
    example: ['phone must be a valid phone number'],
    description: 'Field-level details, e.g. validation messages',
  })
  details?: string[];

  @ApiProperty({ example: '3f2b8a3e-7c1d-4a8e-9f55-0f6c9f8d2b11' })
  correlationId!: string;

  @ApiProperty({ example: '2026-11-27T10:15:30.000Z' })
  timestamp!: string;

  @ApiProperty({ example: '/api/v1/example' })
  path!: string;
}
