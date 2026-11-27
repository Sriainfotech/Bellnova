import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import type { AppConfigService } from '../../config/config.helpers';

const ISSUER = 'bellnova-backend';
const AUDIENCE = 'bellnova-api';

interface AccessTokenClaims {
  sub: string;
  sid: string;
  typ: 'access';
}

/** Short-lived access tokens (JWT, HS256). Sessions are re-checked on every request. */
@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    @Inject(ConfigService) private readonly config: AppConfigService,
  ) {}

  private get secret(): string {
    return this.config.get('AUTH_ACCESS_TOKEN_SECRET', { infer: true });
  }

  get accessTokenTtlSeconds(): number {
    return this.config.get('AUTH_ACCESS_TOKEN_TTL_SECONDS', { infer: true });
  }

  issueAccessToken(userId: string, sessionId: string): Promise<string> {
    return this.jwt.signAsync(
      { sid: sessionId, typ: 'access' },
      {
        secret: this.secret,
        algorithm: 'HS256',
        subject: userId,
        issuer: ISSUER,
        audience: AUDIENCE,
        expiresIn: this.accessTokenTtlSeconds,
      },
    );
  }

  /** Returns the principal or null if the token is invalid in any way. */
  async verifyAccessToken(token: string): Promise<{ userId: string; sessionId: string } | null> {
    try {
      const claims = await this.jwt.verifyAsync<AccessTokenClaims>(token, {
        secret: this.secret,
        algorithms: ['HS256'],
        issuer: ISSUER,
        audience: AUDIENCE,
      });
      if (
        claims.typ !== 'access' ||
        typeof claims.sub !== 'string' ||
        typeof claims.sid !== 'string'
      ) {
        return null;
      }
      return { userId: claims.sub, sessionId: claims.sid };
    } catch {
      return null;
    }
  }
}
