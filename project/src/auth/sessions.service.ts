import { ForbiddenException, Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID, timingSafeEqual } from 'crypto';
import { ACCESS_TOKEN_TTL_SECONDS, REFRESH_TOKEN_TTL_DAYS } from '../common/config/jwt.config';
import { ClientMeta } from '../common/decorators/client-meta.decorator';
import { Role } from '../common/enums';
import { AuthUser, Tx, TX_OPTIONS } from '../common/types';
import { randomToken, sha256 } from '../common/utils/crypto.util';
import { describeDevice } from '../common/utils/device.util';
import { PrismaService } from '../prisma/prisma.service';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number; // access token lifetime in seconds
}

const DAY_MS = 24 * 3600 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const sameHash = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * Session management on top of the ERD's `sessions` table (id, user_id, token_hash, device, ip,
 * created_at, expires_at, rotated_at, revoked_at).
 *
 *  - A session = one logged-in device.
 *  - The ACCESS token is a short-lived JWT (minutes) carrying the session id (`sid`). JwtStrategy checks on
 *    EVERY request that the session is not revoked and the user is not banned, so logout / ban / password reset
 *    are immediate.
 *  - The REFRESH token is "<sessionId>.<secret>" and lives ~7 days. Only sha256(secret) is stored, in
 *    sessions.token_hash, and it is REPLACED on every refresh (rotated_at). Since the session id is part of the
 *    token we can find the session even for an old token: if its secret does not match the current token_hash,
 *    the old token was used a second time => it leaked => ALL sessions of that user are revoked.
 */
@Injectable()
export class SessionsService {
  private readonly logger = new Logger(SessionsService.name);

  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
  ) {}

  private signAccess(user: { id: number; role: string }, sessionId: string) {
    return this.jwt.signAsync({ sub: user.id, role: user.role, sid: sessionId });
  }

  private refreshExpiry() {
    return new Date(Date.now() + REFRESH_TOKEN_TTL_DAYS() * DAY_MS);
  }

  /** Login / register: opens a new session (a new device entry) and returns its first token pair. */
  async start(user: { id: number; role: string }, meta: ClientMeta, deviceName?: string): Promise<TokenPair> {
    const id = randomUUID();
    const secret = randomToken();
    await this.prisma.session.create({
      data: {
        id,
        userId: user.id,
        tokenHash: sha256(secret),
        device: describeDevice(meta.userAgent, deviceName),
        ip: meta.ip,
        expiresAt: this.refreshExpiry(),
      },
    });
    return { accessToken: await this.signAccess(user, id), refreshToken: `${id}.${secret}`, expiresIn: ACCESS_TOKEN_TTL_SECONDS() };
  }

  /** Exchanges a refresh token for a new pair (rotation). */
  async refresh(rawToken: string, meta: ClientMeta): Promise<TokenPair> {
    const [id, secret, extra] = rawToken.split('.');
    if (!id || !secret || extra !== undefined || !UUID_RE.test(id)) throw new UnauthorizedException('Invalid refresh token');

    const session = await this.prisma.session.findUnique({
      where: { id },
      select: {
        id: true,
        userId: true,
        tokenHash: true,
        expiresAt: true,
        revokedAt: true,
        user: { select: { id: true, role: true, isBanned: true } },
      },
    });
    if (!session) throw new UnauthorizedException('Invalid refresh token');
    if (session.revokedAt || session.expiresAt < new Date()) throw new UnauthorizedException('Session expired. Please log in again.');

    const presentedHash = sha256(secret);
    // The session exists but this is NOT its current secret => an already-rotated token is being replayed
    if (!sameHash(presentedHash, session.tokenHash)) return this.onReuse(session.userId);

    if (session.user.isBanned) {
      await this.revokeAll(session.userId);
      throw new ForbiddenException('Your account has been banned');
    }

    // Atomic rotation: only ONE of two parallel requests with the same token can match the old hash
    const nextSecret = randomToken();
    const rotated = await this.prisma.session.updateMany({
      where: { id, tokenHash: presentedHash, revokedAt: null },
      data: { tokenHash: sha256(nextSecret), rotatedAt: new Date(), expiresAt: this.refreshExpiry(), ip: meta.ip ?? undefined },
    });
    if (rotated.count === 0) return this.onReuse(session.userId);

    return {
      accessToken: await this.signAccess(session.user, id),
      refreshToken: `${id}.${nextSecret}`,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS(),
    };
  }

  private async onReuse(userId: number): Promise<never> {
    await this.revokeAll(userId);
    this.logger.warn(`Refresh token reuse detected: all sessions of user ${userId} were terminated`);
    throw new UnauthorizedException('Security alert: this session was used from another place. All devices were logged out, please log in again.');
  }

  // ------------------------------ device list ------------------------------

  async list(user: AuthUser) {
    const rows = await this.prisma.session.findMany({
      where: { userId: user.id, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, device: true, ip: true, createdAt: true, rotatedAt: true },
      orderBy: { createdAt: 'desc' },
    });
    return rows
      .map((s) => ({ id: s.id, device: s.device, ip: s.ip, createdAt: s.createdAt, lastActiveAt: s.rotatedAt ?? s.createdAt, current: s.id === user.sessionId }))
      .sort((a, b) => b.lastActiveAt.getTime() - a.lastActiveAt.getTime());
  }

  /** Logs out ONE device (e.g. the internet-cafe computer). Users can only touch their own sessions. */
  async revokeOne(userId: number, sessionId: string) {
    const res = await this.prisma.session.updateMany({
      where: { id: sessionId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (res.count === 0) throw new NotFoundException('Session not found');
    return { message: 'Device logged out' };
  }

  /** Revokes every session of a user, optionally keeping one (used by "change password"). */
  async revokeAll(userId: number, exceptSessionId?: string, tx?: Tx) {
    const db = tx ?? this.prisma;
    const res = await db.session.updateMany({
      where: { userId, revokedAt: null, ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}) },
      data: { revokedAt: new Date() },
    });
    return res.count;
  }

  /** Housekeeping (nightly job): drop dead sessions and reset tokens so the tables stay small. */
  async cleanup() {
    const cutoff = new Date(Date.now() - 30 * DAY_MS);
    const [sessions, resets] = await Promise.all([
      this.prisma.session.deleteMany({ where: { OR: [{ expiresAt: { lt: cutoff } }, { revokedAt: { lt: cutoff } }] } }),
      this.prisma.passwordReset.deleteMany({ where: { expiresAt: { lt: cutoff } } }),
    ]);
    return { sessions: sessions.count, resetTokens: resets.count };
  }
}
