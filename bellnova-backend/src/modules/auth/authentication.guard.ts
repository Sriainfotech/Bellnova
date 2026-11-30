import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ACCESS_POLICY_KEY, type AccessPolicy } from '../access-control/access.decorators';
import type { BellnovaRequest } from '../access-control/access.types';
import { UsersService } from '../users/users.service';
import { SessionsService } from './sessions.service';
import { TokenService } from './token.service';

const UNAUTHENTICATED_MESSAGE = 'Authentication required';

/**
 * Global authentication guard. Every route except those marked @Public()
 * requires a valid Bearer access token whose session is still active and
 * whose user is ACTIVE. Revoking a session takes effect immediately.
 */
@Injectable()
export class AuthenticationGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly sessions: SessionsService,
    private readonly users: UsersService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // WebSocket traffic is authenticated and authorised by the real-time gateway.
    if (context.getType() !== 'http') return true;
    const policy = this.reflector.getAllAndOverride<AccessPolicy | undefined>(ACCESS_POLICY_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (policy?.kind === 'public') return true;

    const request = context.switchToHttp().getRequest<BellnovaRequest>();
    const header = request.headers.authorization;
    const match = typeof header === 'string' ? /^Bearer ([A-Za-z0-9._-]+)$/.exec(header) : null;
    if (!match) throw new UnauthorizedException(UNAUTHENTICATED_MESSAGE);

    const principal = await this.tokens.verifyAccessToken(match[1]);
    if (!principal) throw new UnauthorizedException(UNAUTHENTICATED_MESSAGE);

    const [sessionActive, user] = await Promise.all([
      this.sessions.isActive(principal.sessionId, principal.userId),
      this.users.findById(principal.userId),
    ]);
    if (!sessionActive || !user || user.status !== 'ACTIVE') {
      throw new UnauthorizedException(UNAUTHENTICATED_MESSAGE);
    }

    request.auth = principal;
    return true;
  }
}
