import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { getJwtSecret } from '../common/config/jwt.config';
import { Role } from '../common/enums';
import { AuthUser } from '../common/types';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private prisma: PrismaService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: getJwtSecret(),
    });
  }

  /**
   * Runs on EVERY authenticated request, with ONE indexed query (session joined with its user):
   *  - session revoked (logout, "logout all", password reset, token theft) -> 401 immediately
   *  - user banned -> 403 immediately, even if the access token is still valid for minutes
   * It also loads the fresh role from the database. The password is never selected.
   */
  async validate(payload: { sub: number; sid: string }): Promise<AuthUser> {
    if (!payload.sid) throw new UnauthorizedException('Invalid token');
    const session = await this.prisma.session.findUnique({
      where: { id: payload.sid },
      select: {
        userId: true,
        revokedAt: true,
        expiresAt: true,
        user: { select: { id: true, email: true, role: true, isBanned: true } },
      },
    });
    if (!session || session.userId !== payload.sub || session.revokedAt || session.expiresAt < new Date()) {
      throw new UnauthorizedException('Session has ended. Please log in again.');
    }
    if (session.user.isBanned) throw new ForbiddenException('Your account has been banned');
    return { id: session.user.id, email: session.user.email, role: session.user.role as Role, sessionId: payload.sid };
  }
}
