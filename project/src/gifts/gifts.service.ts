import { BadRequestException, ConflictException, GoneException, Injectable, NotFoundException } from '@nestjs/common';
import { CreditSource, GiftStatus, NotificationType, PlanKind } from '../common/enums';
import { AuthUser, TX_OPTIONS } from '../common/types';
import { CreditsService } from '../credits/credits.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';

@Injectable()
export class GiftsService {
  constructor(
    private prisma: PrismaService,
    private credits: CreditsService,
    private subscriptions: SubscriptionsService,
    private notifications: NotificationsService,
  ) {}

  /** Gift cards I bought (with their codes, to forward to the recipients). */
  sent(userId: number) {
    return this.prisma.giftCard.findMany({
      where: { purchaserId: userId },
      select: { id: true, code: true, recipientName: true, recipientEmail: true, message: true, status: true, expiresAt: true, redeemedAt: true, plan: { select: { name: true, kind: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Re-sends the code e-mail. Only the purchaser, only an active unexpired card. A new address replaces the old one
   * (so the card always shows where it was last sent). The code itself is never returned here: the worker reads it
   * from the database and mails it.
   */
  async resend(user: AuthUser, id: number, newEmail?: string) {
    const card = await this.prisma.giftCard.findFirst({ where: { id, purchaserId: user.id } });
    if (!card) throw new NotFoundException('Gift card not found');
    if (card.status === GiftStatus.REDEEMED) throw new ConflictException('This gift was already redeemed');
    if (card.status !== GiftStatus.ACTIVE || card.expiresAt < new Date()) throw new GoneException('This gift card is no longer valid');

    const email = (newEmail ?? card.recipientEmail)?.toLowerCase().trim();
    if (!email) throw new BadRequestException('This card has no e-mail address yet: send recipientEmail');
    if (email !== card.recipientEmail) await this.prisma.giftCard.update({ where: { id }, data: { recipientEmail: email } });

    await this.notifications.enqueueGiftEmail(id, true);
    const [name, domain] = email.split('@');
    return { message: 'The gift e-mail was queued', sentTo: `${name.slice(0, 2)}****@${domain}` };
  }

  /**
   * Redeem = ONE transaction: the card flips active -> redeemed with a conditional UPDATE (so two people typing the
   * same code at the same instant cannot both win), then the credit / subscription is granted.
   * Wrong codes and expired codes answer differently on purpose only AFTER the code format is valid; the endpoint is
   * rate-limited (5/min) so codes cannot be guessed.
   */
  async redeem(user: AuthUser, rawCode: string, childId?: number) {
    const code = rawCode.trim().toUpperCase();
    const card = await this.prisma.giftCard.findUnique({ where: { code }, include: { plan: true } });
    if (!card) throw new NotFoundException('Gift code not found');
    if (card.status === GiftStatus.REDEEMED) throw new ConflictException('This gift code was already used');
    if (card.status === GiftStatus.CANCELLED) throw new GoneException('This gift code was cancelled');
    if (card.status === GiftStatus.EXPIRED || card.expiresAt < new Date()) throw new GoneException('This gift code has expired');

    if (card.plan.kind === PlanKind.SUBSCRIPTION && !card.plan.isFamily) {
      if (!childId) throw new BadRequestException('childId is required: which child gets the monthly stories?');
      const child = await this.prisma.child.findFirst({ where: { id: childId, ownerId: user.id, deletedAt: null }, select: { id: true } });
      if (!child) throw new NotFoundException('Child profile not found');
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const flipped = await tx.giftCard.updateMany({
        where: { id: card.id, status: GiftStatus.ACTIVE, expiresAt: { gt: new Date() } },
        data: { status: GiftStatus.REDEEMED, redeemedById: user.id, redeemedAt: new Date() },
      });
      if (flipped.count === 0) throw new ConflictException('This gift code was already used');

      if (card.plan.kind === PlanKind.SUBSCRIPTION) {
        await this.subscriptions.activate(tx, { userId: user.id, childId: card.plan.isFamily ? null : childId!, planId: card.planId, periodDays: card.plan.periodDays! });
      } else {
        await this.credits.grant(tx, { userId: user.id, giftCardId: card.id, source: CreditSource.GIFT, granted: card.plan.storiesIncluded, expiresAt: null });
      }
      return this.notifications.createMany(tx, [
        { userId: card.purchaserId, type: NotificationType.GIFT_REDEEMED, title: `${card.recipientName} opened your gift 🎁`, body: card.plan.name, data: { giftCardId: card.id } },
      ]);
    }, TX_OPTIONS);
    await this.notifications.dispatch(created);
    return { message: 'Gift redeemed', plan: card.plan.name };
  }
}
