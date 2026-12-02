import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CreditSource, DeliveryStatus, NotificationType, RequestStatus, SubscriptionStatus } from '../common/enums';
import { Tx, TX_OPTIONS } from '../common/types';
import { addDays, addMonths, monthKey } from '../common/utils/query.util';
import { PersonalizationFields, renderScript } from '../common/utils/template.util';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateSubscriptionDto } from './dto/subscription.dto';

const subSelect = {
  id: true,
  status: true,
  currentPeriodStart: true,
  currentPeriodEnd: true,
  cancelAtPeriodEnd: true,
  child: { select: { id: true, name: true } },
  plan: { select: { id: true, name: true, storiesIncluded: true, isFamily: true } },
  narrator: { select: { id: true, displayName: true } },
  category: { select: { id: true, name: true } },
  deliveries: { select: { periodMonth: true, status: true, requestId: true }, orderBy: { periodMonth: 'desc' }, take: 6 },
} satisfies Prisma.SubscriptionSelect;

@Injectable()
export class SubscriptionsService {
  private readonly logger = new Logger(SubscriptionsService.name);

  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
  ) {}

  // ------------------------------ parent endpoints (service 102) ------------------------------

  list(userId: number) {
    return this.prisma.subscription.findMany({ where: { userId }, select: subSelect, orderBy: { createdAt: 'desc' } });
  }

  /** Preferences for the automatic monthly story (the narrator / theme / music the parent likes). */
  async update(userId: number, id: number, dto: UpdateSubscriptionDto) {
    await this.requireOwned(userId, id);
    if (dto.narratorId) {
      const n = await this.prisma.narrator.findFirst({ where: { id: dto.narratorId, isActive: true }, select: { id: true } });
      if (!n) throw new BadRequestException('Unknown narrator');
    }
    if (dto.categoryId) {
      const c = await this.prisma.storyCategory.findFirst({ where: { id: dto.categoryId, kind: 'theme' }, select: { id: true } });
      if (!c) throw new BadRequestException('Unknown category');
    }
    if (dto.musicId) {
      const m = await this.prisma.musicTrack.findFirst({ where: { id: dto.musicId, isActive: true }, select: { id: true } });
      if (!m) throw new BadRequestException('Unknown music track');
    }
    await this.prisma.subscription.update({ where: { id }, data: { narratorId: dto.narratorId, categoryId: dto.categoryId, musicId: dto.musicId } });
    return this.get(userId, id);
  }

  async pause(userId: number, id: number) {
    return this.transition(userId, id, SubscriptionStatus.ACTIVE, SubscriptionStatus.PAUSED);
  }

  async resume(userId: number, id: number) {
    return this.transition(userId, id, SubscriptionStatus.PAUSED, SubscriptionStatus.ACTIVE);
  }

  /** Cancel = no more stories after the paid period (what was paid for is still delivered). */
  async cancel(userId: number, id: number) {
    const res = await this.prisma.subscription.updateMany({
      where: { id, userId, status: { in: [SubscriptionStatus.ACTIVE, SubscriptionStatus.PAUSED] } },
      data: { cancelAtPeriodEnd: true },
    });
    if (res.count === 0) throw new NotFoundException('Subscription not found');
    return this.get(userId, id);
  }

  async get(userId: number, id: number) {
    const s = await this.prisma.subscription.findFirst({ where: { id, userId }, select: subSelect });
    if (!s) throw new NotFoundException('Subscription not found');
    return s;
  }

  private async requireOwned(userId: number, id: number) {
    const s = await this.prisma.subscription.findFirst({ where: { id, userId }, select: { id: true } });
    if (!s) throw new NotFoundException('Subscription not found');
  }

  private async transition(userId: number, id: number, from: string, to: string) {
    const res = await this.prisma.subscription.updateMany({ where: { id, userId, status: from }, data: { status: to } });
    if (res.count === 0) throw new ConflictException(`Only a ${from} subscription can become ${to}`);
    return this.get(userId, id);
  }

  // ------------------------------ called by the order fulfilment (inside its transaction) ------------------------------

  /**
   * Prepaid model: buying the plan creates the subscription, or EXTENDS the live one of the same child.
   * (Automatic card renewal is a payment-provider feature; the prepaid design needs no stored card.)
   */
  async activate(tx: Tx, input: { userId: number; childId: number | null; planId: number; periodDays: number }) {
    const now = new Date();
    const live = await tx.subscription.findFirst({ where: { userId: input.userId, childId: input.childId, status: { in: [SubscriptionStatus.ACTIVE, SubscriptionStatus.PAUSED] } } });
    if (live) {
      const base = live.currentPeriodEnd > now ? live.currentPeriodEnd : now;
      return tx.subscription.update({ where: { id: live.id }, data: { currentPeriodEnd: addDays(base, input.periodDays), cancelAtPeriodEnd: false } });
    }
    const sub = await tx.subscription.create({
      data: { userId: input.userId, childId: input.childId, planId: input.planId, currentPeriodStart: now, currentPeriodEnd: addDays(now, input.periodDays) },
    });
    await this.scheduleDelivery(tx, sub.id); // the FIRST story starts right away
    return sub;
  }

  // ------------------------------ the monthly story ------------------------------

  /**
   * Creates this month's delivery + story request for a subscription. Idempotent: UNIQUE(subscription_id,
   * period_month) means running the job twice (or on two servers) can never create two stories for the same month.
   * Returns the request id, or null when this month already has one / nothing can be picked.
   */
  async scheduleDelivery(tx: Tx, subscriptionId: number): Promise<number | null> {
    const sub = await tx.subscription.findUnique({
      where: { id: subscriptionId },
      include: { plan: true, child: { include: { interests: { select: { interest: { select: { name: true } } } } } } },
    });
    if (!sub || sub.status !== SubscriptionStatus.ACTIVE) return null;
    if (!sub.child) {
      await this.grantFamilyQuota(tx, sub);
      return null;
    }
    if (sub.child.deletedAt) return null;
    const period = monthKey();

    // Claim the month first: a duplicate INSERT fails here and nothing else happens
    const claimed = await tx.subscriptionDelivery.createMany({ data: [{ subscriptionId, periodMonth: period }], skipDuplicates: true });
    if (claimed.count === 0) return null;

    const template = await this.pickTemplate(tx, sub);
    const narrator = sub.narratorId
      ? await tx.narrator.findFirst({ where: { id: sub.narratorId, isActive: true } })
      : await tx.narrator.findFirst({ where: { isActive: true }, orderBy: { completedCount: 'asc' } }); // spread the work
    if (!template || !narrator) {
      this.logger.warn(`Subscription ${subscriptionId}: no template/narrator available for ${period}`);
      await tx.subscriptionDelivery.updateMany({ where: { subscriptionId, periodMonth: period }, data: { status: DeliveryStatus.SKIPPED } });
      return null;
    }

    const c = sub.child;
    const age = new Date().getUTCFullYear() - c.birthYear;
    const fields: PersonalizationFields = {
      child_name: c.name,
      gender: c.gender as 'boy' | 'girl' | null,
      age: String(age),
      city: c.city ?? undefined,
      friend_name: c.bestFriendName ?? undefined,
      pet_name: c.petName ?? undefined,
      pet_type: c.petType ?? undefined,
      interest: c.interests[0]?.interest.name,
    };
    const request = await tx.storyRequest.create({
      data: {
        ownerId: sub.userId,
        childId: c.id,
        templateId: template.id,
        narratorId: narrator.id,
        musicId: sub.musicId,
        durationMinutes: template.durationMin,
        fields: fields as Prisma.InputJsonValue,
        scriptText: renderScript(template.body, fields, template.locale as 'ar' | 'en'),
        locale: template.locale,
        status: RequestStatus.SCRIPT_REVIEW, // no credit: the subscription itself paid for it
        submittedAt: new Date(),
      },
      select: { id: true },
    });
    await tx.subscriptionDelivery.updateMany({ where: { subscriptionId, periodMonth: period }, data: { requestId: request.id } });
    return request.id;
  }

  /**
   * Family plan: no automatic story. Every billing month adds a shared quota of story credits that any child can use;
   * what is left expires when the month ends. Idempotent through UNIQUE(subscription_id, period_month).
   */
  private async grantFamilyQuota(tx: Tx, sub: { id: number; userId: number; currentPeriodStart: Date; currentPeriodEnd: Date; plan: { storiesIncluded: number } }) {
    const now = new Date();
    let n = 0;
    while (addMonths(sub.currentPeriodStart, n + 1) <= now) n++;
    const start = addMonths(sub.currentPeriodStart, n);
    // a 30-day purchase must not earn a second quota for the day or two left over in a short month
    if (n > 0 && start >= addDays(sub.currentPeriodEnd, -3)) return;
    const claimed = await tx.subscriptionDelivery.createMany({
      data: [{ subscriptionId: sub.id, periodMonth: monthKey(start), status: DeliveryStatus.DELIVERED, deliveredAt: now }],
      skipDuplicates: true,
    });
    if (claimed.count === 0) return;
    const next = addMonths(sub.currentPeriodStart, n + 1);
    const expiresAt = next < sub.currentPeriodEnd && addDays(next, 3) < sub.currentPeriodEnd ? next : sub.currentPeriodEnd;
    await tx.credit.create({ data: { userId: sub.userId, source: CreditSource.SUBSCRIPTION, granted: sub.plan.storiesIncluded, expiresAt } });
  }

  /**
   * Variety is the cure for "the child gets bored of a repeating pattern": pick a template that fits the age,
   * prefer the subscriber's favourite theme, and NEVER repeat one this child already received while an unused one
   * exists. Only when everything was used, the least-recently-used template comes back.
   */
  private async pickTemplate(tx: Tx, sub: { id: number; childId: number; categoryId: number | null; child?: { birthYear: number } | null }) {
    const age = new Date().getUTCFullYear() - sub.child.birthYear;
    const used = await tx.storyRequest.findMany({
      where: { childId: sub.childId, status: { not: RequestStatus.CANCELLED } },
      select: { templateId: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
    const usedIds = used.map((u) => u.templateId);
    const base: Prisma.StoryTemplateWhereInput = { isPublished: true, ageMin: { lte: age }, ageMax: { gte: age }, category: { kind: 'theme' } };

    for (const preferred of sub.categoryId ? [true, false] : [false]) {
      const fresh = await tx.storyTemplate.findFirst({
        where: { ...base, id: { notIn: usedIds }, ...(preferred ? { categoryId: sub.categoryId! } : {}) },
        orderBy: { id: 'asc' },
      });
      if (fresh) return fresh;
    }
    // everything used: take the one used longest ago
    const candidates = await tx.storyTemplate.findMany({ where: base, select: { id: true } });
    const oldestFirst = [...used].reverse().map((u) => u.templateId);
    const pickId = candidates.map((c) => c.id).sort((a, b) => oldestFirst.indexOf(a) - oldestFirst.indexOf(b))[0];
    return pickId ? tx.storyTemplate.findUnique({ where: { id: pickId } }) : null;
  }

  // ------------------------------ nightly job ------------------------------

  /** Delivers this month's story to every live subscription, and closes the ended ones. */
  async runMonthly(): Promise<{ delivered: number; expired: number; reminded: number }> {
    const now = new Date();

    // 1) periods that ended -> expired (or cancelled when the parent asked to cancel)
    const ended = await this.prisma.subscription.findMany({
      where: { status: { in: [SubscriptionStatus.ACTIVE, SubscriptionStatus.PAUSED] }, currentPeriodEnd: { lte: now } },
      select: { id: true, userId: true, cancelAtPeriodEnd: true, child: { select: { name: true } } },
    });
    let reminded = 0;
    for (const s of ended) {
      const created = await this.prisma.$transaction(async (tx) => {
        const res = await tx.subscription.updateMany({
          where: { id: s.id, status: { in: [SubscriptionStatus.ACTIVE, SubscriptionStatus.PAUSED] }, currentPeriodEnd: { lte: now } },
          data: { status: s.cancelAtPeriodEnd ? SubscriptionStatus.CANCELLED : SubscriptionStatus.EXPIRED },
        });
        if (res.count === 0) return [];
        return this.notifications.createMany(tx, [
          { userId: s.userId, type: NotificationType.SUBSCRIPTION_ENDING, title: s.child ? `The subscription of ${s.child.name} has ended` : 'Your family subscription has ended', body: 'Renew to keep the monthly stories coming.', email: !s.cancelAtPeriodEnd },
        ]);
      }, TX_OPTIONS);
      reminded += created.length;
      await this.notifications.dispatch(created);
    }

    // 2) live subscriptions -> this month's story (one transaction per subscription: one failure never blocks the rest)
    const live = await this.prisma.subscription.findMany({ where: { status: SubscriptionStatus.ACTIVE, currentPeriodEnd: { gt: now } }, select: { id: true } });
    let delivered = 0;
    for (const s of live) {
      try {
        const id = await this.prisma.$transaction((tx) => this.scheduleDelivery(tx, s.id), TX_OPTIONS);
        if (id) delivered++;
      } catch (e) {
        this.logger.error(`Monthly delivery failed for subscription ${s.id}: ${(e as Error).message}`);
      }
    }
    return { delivered, expired: ended.length, reminded };
  }
}
