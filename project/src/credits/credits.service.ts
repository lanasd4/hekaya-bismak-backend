import { HttpException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CreditSource } from '../common/enums';
import { Tx } from '../common/types';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Story credits = what a paid order / gift / school package grants. Spending one is a SINGLE statement
 * (per-user lock, then UPDATE), so two parallel requests can never spend the same credit and a
 * balance can never go negative (CHECK used <= granted in prisma/constraints.sql is the last line of defence).
 */
@Injectable()
export class CreditsService {
  constructor(private prisma: PrismaService) {}

  grant(tx: Tx, input: { userId: number; source: CreditSource; granted: number; orderItemId?: number; giftCardId?: number; expiresAt?: Date | null }) {
    return tx.credit.create({
      data: {
        userId: input.userId,
        source: input.source,
        granted: input.granted,
        orderItemId: input.orderItemId,
        giftCardId: input.giftCardId,
        expiresAt: input.expiresAt ?? null,
      },
    });
  }

  /** Spends one credit (the one that expires first). Throws 402 when the user has none. Returns the credit id. */
  async consume(tx: Tx, userId: number): Promise<number> {
    // One user's spends are serialized until commit. (SKIP LOCKED refused parallel requests that still had
    // stories left on the same credit row.)
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(7001, ${userId}::int)`);
    const rows = await tx.$queryRaw<{ id: number }[]>(Prisma.sql`
      UPDATE credits SET used = used + 1
      WHERE id = (
        SELECT id FROM credits
        WHERE user_id = ${userId} AND used < granted AND (expires_at IS NULL OR expires_at > now())
        ORDER BY expires_at ASC NULLS LAST, id ASC
        LIMIT 1
        FOR UPDATE
      )
      RETURNING id`);
    if (rows.length === 0) {
      throw new HttpException('You have no story credits left. Buy a story, a subscription or redeem a gift card.', 402);
    }
    return rows[0].id;
  }

  /** Gives a credit back (request cancelled before production started). */
  async refund(tx: Tx, creditId: number | null | undefined) {
    if (!creditId) return;
    await tx.$executeRaw(Prisma.sql`UPDATE credits SET used = used - 1 WHERE id = ${creditId} AND used > 0`);
  }

  async balance(userId: number) {
    const rows = await this.prisma.$queryRaw<{ remaining: bigint | null }[]>(Prisma.sql`
      SELECT COALESCE(SUM(granted - used), 0) AS remaining FROM credits
      WHERE user_id = ${userId} AND (expires_at IS NULL OR expires_at > now())`);
    return { remaining: Number(rows[0]?.remaining ?? 0) };
  }
}
