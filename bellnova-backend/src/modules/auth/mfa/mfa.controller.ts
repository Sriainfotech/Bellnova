import { BadRequestException, Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiGoneResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Authenticated, CurrentPrincipal, Public } from '../../access-control/access.decorators';
import type { AuthPrincipal } from '../../access-control/access.types';
import { AuthService } from '../auth.service';
import {
  BackupCodesResponse,
  MfaChallengeDto,
  MfaConfirmDto,
  MfaConfirmResponse,
  MfaEnrolResponse,
  MfaVerifyDto,
  RegenerateBackupCodesDto,
  TokenResponse,
} from '../dto/auth.dto';
import { MfaService } from './mfa.service';

/**
 * Two-step verification (ADR-004). The public routes are bound to a short-lived challenge issued by
 * POST /auth/otp/verify, so they can only be used after a correct one-time code.
 */
@ApiTags('Authentication')
@Controller('auth/mfa')
export class MfaController {
  constructor(
    private readonly auth: AuthService,
    private readonly mfa: MfaService,
  ) {}

  @Post('verify')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Complete sign-in with an authenticator code or a backup code (AU-02)' })
  @ApiOkResponse({ type: TokenResponse })
  @ApiUnauthorizedResponse({ description: 'Wrong code' })
  @ApiGoneResponse({ description: 'Challenge expired or already used' })
  @ApiTooManyRequestsResponse({ description: 'Five wrong codes: locked (AU-10)' })
  verify(@Body() body: MfaVerifyDto): Promise<TokenResponse> {
    if (!body.code === !body.backupCode) {
      throw new BadRequestException('Send either code or backupCode');
    }
    return this.auth.completeMfaLogin(body.mfaChallengeId, {
      code: body.code,
      backupCode: body.backupCode,
    });
  }

  @Post('enrol')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Start authenticator set-up; returns the key once (AU-08, AU-05, AU-09)',
  })
  @ApiOkResponse({ type: MfaEnrolResponse })
  @ApiGoneResponse({ description: 'Challenge expired or already used' })
  enrol(@Body() body: MfaChallengeDto): Promise<MfaEnrolResponse> {
    return this.mfa.startEnrolment(body.mfaChallengeId);
  }

  @Post('confirm')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Confirm the first code; returns 8 backup codes once and starts a session',
  })
  @ApiOkResponse({ type: MfaConfirmResponse })
  @ApiUnauthorizedResponse({ description: 'Wrong code' })
  confirm(@Body() body: MfaConfirmDto): Promise<MfaConfirmResponse> {
    return this.auth.confirmMfaEnrolment(body.mfaChallengeId, body.code);
  }

  @Post('backup-codes')
  @Authenticated()
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Regenerate my backup codes (S-01); old codes stop working' })
  @ApiOkResponse({ type: BackupCodesResponse })
  async regenerate(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: RegenerateBackupCodesDto,
  ): Promise<BackupCodesResponse> {
    return { backupCodes: await this.mfa.regenerateBackupCodes(principal.userId, body.code) };
  }
}
