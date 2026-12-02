import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { randomUUID } from 'crypto';
import { BCRYPT_ROUNDS } from '../common/config/jwt.config';
import { AuthUser, TX_OPTIONS } from '../common/types';
import { buildResetToken, parseResetToken, sha256 } from '../common/utils/crypto.util';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SessionsService } from './sessions.service';

const GENERIC_MESSAGE = 'If an account exists for this email, a password reset link has been sent.';
const RESEND_COOLDOWN_MS = 60_000;

/** Uses the ERD's `password_resets` table (id uuid, user_id, token_hash, expires_at, used_at, created_at). */
@Injectable()
export class PasswordService {
  constructor(
    private prisma: PrismaService,
    private sessions: SessionsService,
    private notifications: NotificationsService,
  ) {}

  private ttlMinutes() {
    return Number(process.env.RESET_TOKEN_TTL_MINUTES ?? 30);
  }

  /**
   * Step 1 - "I forgot my password".
   * Always answers the same message, whether the email exists or not (no account enumeration).
   * The email is sent by the queue worker, so this endpoint is always fast.
   */
  async forgot(rawEmail: string) {
    const email = rawEmail.toLowerCase().trim();
    const user = await this.prisma.user.findUnique({ where: { email }, select: { id: true, isBanned: true } });
    if (!user || user.isBanned) return { message: GENERIC_MESSAGE };

    // At most one reset email per minute per account (stops mail-bombing a victim)
    const recent = await this.prisma.passwordReset.findFirst({
      where: { userId: user.id, createdAt: { gt: new Date(Date.now() - RESEND_COOLDOWN_MS) } },
      select: { id: true },
    });
    if (recent) return { message: GENERIC_MESSAGE };

    const id = randomUUID();
    await this.prisma.$transaction([
      // only the newest link is valid
      this.prisma.passwordReset.deleteMany({ where: { userId: user.id, usedAt: null } }),
      this.prisma.passwordReset.create({
        data: { id, userId: user.id, tokenHash: sha256(buildResetToken(id)), expiresAt: new Date(Date.now() + this.ttlMinutes() * 60_000) },
      }),
    ]);
    await this.notifications.enqueuePasswordReset(id); // after commit; the job carries only the id
    return { message: GENERIC_MESSAGE };
  }

  /** Step 2 - the user opened the emailed link and chose a new password. */
  async reset(token: string, newPassword: string) {
    const id = parseResetToken(token); // HMAC check, constant-time
    if (!id) throw new BadRequestException('Invalid or expired reset link');

    const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS());

    const userId = await this.prisma.$transaction(async (tx) => {
      // Single-use: only one request can flip used_at from NULL, even if the link is submitted twice at once
      const consumed = await tx.passwordReset.updateMany({
        where: { id, tokenHash: sha256(token), usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
      });
      if (consumed.count === 0) throw new BadRequestException('Invalid or expired reset link');

      const row = await tx.passwordReset.findUnique({ where: { id }, select: { userId: true } });
      await tx.user.update({ where: { id: row.userId }, data: { passwordHash } });
      // A reset means "I may have lost control of my account": log out every device
      await this.sessions.revokeAll(row.userId, undefined, tx);
      await tx.passwordReset.deleteMany({ where: { userId: row.userId, usedAt: null } });
      return row.userId;
    }, TX_OPTIONS);

    await this.notifications.enqueuePasswordChanged(userId);
    return { message: 'Password updated. Please log in with your new password.' };
  }

  /** Logged-in user changes the password: every OTHER device is logged out. */
  async change(user: AuthUser, currentPassword: string, newPassword: string) {
    const record = await this.prisma.user.findUnique({ where: { id: user.id }, select: { passwordHash: true } });
    if (!record || !(await bcrypt.compare(currentPassword, record.passwordHash))) {
      throw new UnauthorizedException('Current password is incorrect');
    }
    const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS());
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      await this.sessions.revokeAll(user.id, user.sessionId, tx);
    }, TX_OPTIONS);
    await this.notifications.enqueuePasswordChanged(user.id);
    return { message: 'Password changed. Other devices were logged out.' };
  }
}
