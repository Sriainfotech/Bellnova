import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Authenticated, CurrentPrincipal, Public } from '../access-control/access.decorators';
import type { AuthPrincipal } from '../access-control/access.types';
import { AuthService } from './auth.service';
import {
  RefreshTokenDto,
  RequestOtpDto,
  RequestOtpResponse,
  SessionResponse,
  TokenResponse,
  VerifyOtpDto,
  VerifyOtpResponse,
} from './dto/auth.dto';
import { OtpService } from './otp/otp.service';
import { SessionsService } from './sessions.service';

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly otp: OtpService,
    private readonly sessions: SessionsService,
  ) {}

  @Post('otp/request')
  @Public()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Send a one-time code to a mobile number (all user types)' })
  @ApiAcceptedResponse({ type: RequestOtpResponse })
  async requestOtp(@Body() body: RequestOtpDto): Promise<RequestOtpResponse> {
    const result = await this.otp.request(body.phone);
    return {
      message: 'If the number can receive SMS, a verification code has been sent',
      ...result,
    };
  }

  @Post('otp/verify')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Verify the code. Starts a session, or returns an MFA challenge for privileged roles when MFA is enforced',
  })
  @ApiOkResponse({ type: VerifyOtpResponse })
  verifyOtp(@Body() body: VerifyOtpDto): Promise<VerifyOtpResponse> {
    return this.auth.loginWithOtp(body.phone, body.code, body.deviceName ?? null);
  }

  @Post('refresh')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotate the refresh token and get a new access token' })
  @ApiOkResponse({ type: TokenResponse })
  refresh(@Body() body: RefreshTokenDto): Promise<TokenResponse> {
    return this.auth.refresh(body.refreshToken);
  }

  @Post('logout')
  @Authenticated()
  @ApiBearerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'End the current session' })
  @ApiNoContentResponse()
  async logout(@CurrentPrincipal() principal: AuthPrincipal): Promise<void> {
    await this.sessions.revoke(principal.sessionId, 'LOGOUT', principal.userId, principal.userId);
  }

  @Get('sessions')
  @Authenticated()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List my active sessions (devices)' })
  @ApiOkResponse({ type: [SessionResponse] })
  async listSessions(@CurrentPrincipal() principal: AuthPrincipal): Promise<SessionResponse[]> {
    const sessions = await this.sessions.listActive(principal.userId);
    return sessions.map((s) => ({
      id: s.id,
      deviceName: s.deviceName,
      createdAt: s.createdAt.toISOString(),
      lastUsedAt: s.lastUsedAt.toISOString(),
      expiresAt: s.expiresAt.toISOString(),
      current: s.id === principal.sessionId,
    }));
  }

  @Delete('sessions/:sessionId')
  @Authenticated()
  @ApiBearerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Sign out one of my devices' })
  @ApiNoContentResponse()
  async revokeSession(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('sessionId', new ParseUUIDPipe()) sessionId: string,
  ): Promise<void> {
    // Scoped to the caller's own sessions: another user's session ID is "not found".
    const revoked = await this.sessions.revoke(
      sessionId,
      'USER_REVOKED',
      principal.userId,
      principal.userId,
    );
    if (!revoked) throw new NotFoundException('Session not found');
  }
}
