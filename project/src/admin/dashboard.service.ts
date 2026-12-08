import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AppCache } from '../common/cache/app-cache.service';
import { ListenVia, NotificationType, OrderStatus, OrgStatus, PlanKind, Role, StoryStatus } from '../common/enums';
import { SettingsService } from '../common/settings/settings.service';
import { PaginationDto } from '../common/dto/pagination.dto';
import { buildMeta, safeUserSelect, TX_OPTIONS } from '../common/types';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { AdminAccountsQueryDto, AdminRequestsQueryDto, AdminStoriesQueryDto, AnnouncementDto, AudienceQueryDto } from './dto/dashboard.dto';

const DAY = 24 * 3600 * 1000;
const PERIODS = { week: { days: 7, bucket: 'day' }, month: { days: 30, bucket: 'week' }, year: { days: 365, bucket: 'month' } } as const;

const percentChange = (now: number, before: number) => (before ? Math.round(((now - before) / before) * 1000) / 10 : null);
const mask = (name: string | undefined, hide: boolean) => (name && hide ? `${[...name][0]}***` : (name ?? null));
const contains = (value: string) => ({ contains: value, mode: 'insensitive' as const });
const paging = (q: PaginationDto) => ({ skip: (q.page - 1) * q.limit, take: q.limit });

/** Data of the five admin dashboard screens. */
@Injectable()
export class DashboardService {
  constructor(
    private prisma: PrismaService,
    private cache: AppCache,
    private settings: SettingsService,
    private notifications: NotificationsService,
  ) {}

  // ------------------------------ screen 1: overview ------------------------------

  overview(period: keyof typeof PERIODS = 'month') {
    return this.cache.wrap('stats', `overview:${period}`, () => this.computeOverview(period), 60);
  }

  private async computeOverview(period: keyof typeof PERIODS) {
    const { days, bucket } = PERIODS[period];
    const now = Date.now();
    const from = new Date(now - days * DAY);
    const previous = new Date(now - 2 * days * DAY);
    const inPeriod = { gte: from };
    const before = { gte: previous, lt: from };
    const paid = { status: OrderStatus.PAID };
    const activeIn = (range: { gte: Date; lt?: Date }) =>
      this.prisma.user.groupBy({ by: ['role'], where: { sessions: { some: { OR: [{ createdAt: range }, { rotatedAt: range }] } } }, _count: { _all: true } });

    const [revenue, revenueBefore, familySubs, giftCards, schools, newSchools, classrooms, printedCards, active, activeBefore, stories, newStories, storiesBefore, listens, qrScans, completion, storySeries, listenSeries, themes] = await Promise.all([
      this.prisma.order.aggregate({ where: { ...paid, paidAt: inPeriod }, _sum: { total: true } }),
      this.prisma.order.aggregate({ where: { ...paid, paidAt: before }, _sum: { total: true } }),
      this.prisma.subscription.count({ where: { status: 'active', plan: { isFamily: true } } }),
      this.prisma.giftCard.count({ where: { createdAt: inPeriod } }),
      this.prisma.organization.count({ where: { status: OrgStatus.ACTIVE } }),
      this.prisma.organization.count({ where: { status: OrgStatus.ACTIVE, createdAt: inPeriod } }),
      this.prisma.classroom.count({ where: { organization: { status: OrgStatus.ACTIVE } } }),
      this.prisma.printCard.aggregate({ where: { status: { notIn: ['awaiting_payment', 'cancelled'] } }, _sum: { quantity: true } }),
      activeIn(inPeriod),
      activeIn(before),
      this.prisma.story.count({ where: { status: StoryStatus.PUBLISHED } }),
      this.prisma.story.count({ where: { status: StoryStatus.PUBLISHED, publishedAt: inPeriod } }),
      this.prisma.story.count({ where: { status: StoryStatus.PUBLISHED, publishedAt: before } }),
      this.prisma.listeningEvent.count({ where: { createdAt: inPeriod } }),
      this.prisma.listeningEvent.count({ where: { createdAt: inPeriod, via: ListenVia.QR } }),
      // a listen is "complete" when at least 90% of the story was heard (events without duration are page opens)
      this.prisma.$queryRaw<{ started: number; completed: number }[]>`
        SELECT COUNT(*)::int AS started, COUNT(*) FILTER (WHERE e.seconds >= s.duration_seconds * 0.9)::int AS completed
        FROM listening_events e JOIN stories s ON s.id = e.story_id WHERE e.seconds > 0 AND e.created_at >= ${from}`,
      this.prisma.$queryRaw<{ date: Date; count: number }[]>`
        SELECT date_trunc(${bucket}, published_at) AS date, COUNT(*)::int AS count FROM stories
        WHERE status = 'published' AND published_at >= ${from} GROUP BY 1 ORDER BY 1`,
      this.prisma.$queryRaw<{ date: Date; count: number; qr: number }[]>`
        SELECT date_trunc(${bucket}, created_at) AS date, COUNT(*)::int AS count, COUNT(*) FILTER (WHERE via = ${ListenVia.QR})::int AS qr
        FROM listening_events WHERE created_at >= ${from} GROUP BY 1 ORDER BY 1`,
      this.prisma.$queryRaw<{ name: string; count: number }[]>`
        SELECT c.name, COUNT(*)::int AS count FROM story_requests r
        JOIN story_templates t ON t.id = r.template_id JOIN story_categories c ON c.id = t.category_id
        WHERE r.status <> 'cancelled' AND r.created_at >= ${from} GROUP BY c.name ORDER BY 2 DESC LIMIT 5`,
    ]);

    const sum = (rows: { _count: { _all: number } }[]) => rows.reduce((n, r) => n + r._count._all, 0);
    const role = (name: string) => active.find((r) => r.role === name)?._count._all ?? 0;
    const themeTotal = themes.reduce((n, t) => n + t.count, 0);
    const day = (d: Date) => d.toISOString().slice(0, 10);
    const total = Number(revenue._sum.total ?? 0);

    return {
      period,
      revenue: { total: String(revenue._sum.total ?? 0), changePercent: percentChange(total, Number(revenueBefore._sum.total ?? 0)), activeFamilySubscriptions: familySubs, giftCardsSold: giftCards },
      schools: { total: schools, new: newSchools, classrooms, printedCards: printedCards._sum.quantity ?? 0 },
      activeUsers: { total: sum(active), changePercent: percentChange(sum(active), sum(activeBefore)), parents: role(Role.PARENT), schoolAccounts: role(Role.SCHOOL_ADMIN) },
      stories: { total: stories, new: newStories, changePercent: percentChange(newStories, storiesBefore) },
      listening: {
        listens,
        qrScans,
        completionRate: completion[0]?.started ? Math.round((completion[0].completed / completion[0].started) * 1000) / 10 : null,
      },
      series: {
        bucket,
        stories: storySeries.map((s) => ({ date: day(s.date), count: s.count })),
        listens: listenSeries.map((s) => ({ date: day(s.date), count: s.count, qrScans: s.qr })),
      },
      topThemes: themes.map((t) => ({ name: t.name, count: t.count, percent: Math.round((t.count / themeTotal) * 100) })),
    };
  }

  async requests(q: AdminRequestsQueryDto) {
    const { hideChildNames } = await this.settings.get();
    const where: Prisma.StoryRequestWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.type ? { classroomId: q.type === 'school' ? { not: null } : null } : {}),
      ...(q.search ? { OR: [{ template: { title: contains(q.search) } }, { owner: { name: contains(q.search) } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.storyRequest.findMany({
        where, ...paging(q), orderBy: { createdAt: 'desc' },
        select: { id: true, status: true, kind: true, failedStage: true, failureReason: true, createdAt: true, classroomId: true, owner: { select: { name: true } }, child: { select: { name: true } }, classroom: { select: { name: true } }, template: { select: { title: true } }, narrator: { select: { displayName: true } }, story: { select: { id: true, linkCode: true, linkDisabled: true } } },
      }),
      this.prisma.storyRequest.count({ where }),
    ]);
    const data = rows.map((r) => ({
      id: r.id, status: r.status, kind: r.kind, failedStage: r.failedStage, failureReason: r.failureReason, createdAt: r.createdAt, type: r.kind === 'sample' ? 'sample' : r.classroomId ? 'school' : 'family',
      customer: r.owner.name, beneficiary: r.classroom?.name ?? mask(r.child?.name, hideChildNames),
      storyTitle: r.template.title, narrator: r.narrator.displayName,
      storyId: r.story?.id ?? null, qrCode: r.story?.linkCode ?? null, linkActive: r.story ? !r.story.linkDisabled : null,
    }));
    return { data, meta: buildMeta(total, q.page, q.limit) };
  }

  // ------------------------------ screen 2: stories & content ------------------------------

  private storySelect = {
    id: true, title: true, durationSeconds: true, status: true, linkCode: true, linkDisabled: true, publishedAt: true, createdAt: true, coverPath: true,
    child: { select: { name: true } }, owner: { select: { name: true } },
    request: { select: { classroomId: true, classroom: { select: { name: true } }, template: { select: { title: true } } } },
  } satisfies Prisma.StorySelect;

  // story titles contain the child's name, so a masked listing shows the template title instead
  private presentStory(s: Prisma.StoryGetPayload<{ select: DashboardService['storySelect'] }>, hide: boolean) {
    return {
      id: s.id, title: hide ? s.request.template.title : s.title, durationSeconds: s.durationSeconds, status: s.status,
      type: s.request.classroomId ? 'school' : 'family', owner: s.owner.name,
      beneficiary: s.request.classroom?.name ?? mask(s.child?.name, hide),
      qrCode: s.linkCode, linkActive: !s.linkDisabled, createdAt: s.createdAt, publishedAt: s.publishedAt,
      audioUrl: `/stories/${s.id}/audio`, coverUrl: s.coverPath ? `/stories/${s.id}/cover` : null,
    };
  }

  async stories(q: AdminStoriesQueryDto) {
    const { hideChildNames } = await this.settings.get();
    const where: Prisma.StoryWhereInput = {
      ...(q.type ? { request: { classroomId: q.type === 'school' ? { not: null } : null } } : {}),
      ...(q.linkStatus ? { linkDisabled: q.linkStatus === 'disabled' } : {}),
      ...(q.search ? { OR: [{ title: contains(q.search) }, { child: { name: contains(q.search) } }, { linkCode: contains(q.search) }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.story.findMany({ where, ...paging(q), orderBy: { createdAt: 'desc' }, select: this.storySelect }),
      this.prisma.story.count({ where }),
    ]);
    return { data: rows.map((s) => this.presentStory(s, hideChildNames)), meta: buildMeta(total, q.page, q.limit) };
  }

  async story(id: number) {
    const { hideChildNames } = await this.settings.get();
    const s = await this.prisma.story.findUnique({ where: { id }, select: this.storySelect });
    if (!s) throw new NotFoundException('Story not found');
    return this.presentStory(s, hideChildNames);
  }

  /** "Stop the link": the QR, the short link, family share links and printed cards stop answering until enabled again. */
  async setStoryLink(id: number, active: boolean) {
    const res = await this.prisma.story.updateMany({ where: { id }, data: { linkDisabled: !active } });
    if (res.count === 0) throw new NotFoundException('Story not found');
    return { id, linkActive: active };
  }

  // ------------------------------ screen 3: users & schools ------------------------------

  private accountSelect = {
    ...safeUserSelect,
    organizations: { select: { id: true, name: true, status: true, _count: { select: { classrooms: true } } } },
    subscriptions: { where: { status: { in: ['active', 'paused'] } }, orderBy: { currentPeriodEnd: 'desc' }, take: 1, select: { status: true, currentPeriodEnd: true, plan: { select: { name: true } } } },
    orders: { where: { status: 'paid' }, orderBy: { paidAt: 'desc' }, take: 1, select: { items: { take: 1, select: { plan: { select: { name: true } } } } } },
    credits: { where: { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date(0) } }] }, select: { granted: true, used: true, expiresAt: true } },
    _count: { select: { stories: true, children: true } },
  } satisfies Prisma.UserSelect;

  private presentAccount(u: Prisma.UserGetPayload<{ select: DashboardService['accountSelect'] }>) {
    const { organizations, subscriptions, orders, credits, _count, ...user } = u;
    const live = credits.filter((c) => !c.expiresAt || c.expiresAt > new Date());
    const granted = live.reduce((n, c) => n + c.granted, 0);
    return {
      ...user,
      type: u.role === Role.SCHOOL_ADMIN ? 'school' : 'family',
      organization: organizations[0] ? { id: organizations[0].id, name: organizations[0].name, status: organizations[0].status, classrooms: organizations[0]._count.classrooms } : null,
      plan: subscriptions[0]?.plan.name ?? orders[0]?.items[0]?.plan.name ?? null,
      subscription: subscriptions[0] ? { status: subscriptions[0].status, renewsAt: subscriptions[0].currentPeriodEnd } : null,
      credits: { granted, remaining: granted - live.reduce((n, c) => n + c.used, 0) },
      stories: _count.stories,
      children: _count.children,
    };
  }

  async accounts(q: AdminAccountsQueryDto) {
    const where: Prisma.UserWhereInput = {
      deletedAt: null,
      role: q.type ? (q.type === 'school' ? Role.SCHOOL_ADMIN : Role.PARENT) : { in: [Role.PARENT, Role.SCHOOL_ADMIN] },
      ...(q.banned !== undefined ? { isBanned: q.banned } : {}),
      ...(q.search ? { OR: [{ name: contains(q.search) }, { email: contains(q.search) }, { organizations: { some: { name: contains(q.search) } } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({ where, ...paging(q), orderBy: { createdAt: 'desc' }, select: this.accountSelect }),
      this.prisma.user.count({ where }),
    ]);
    return { data: rows.map((u) => this.presentAccount(u)), meta: buildMeta(total, q.page, q.limit) };
  }

  async account(id: number) {
    const u = await this.prisma.user.findFirst({ where: { id, deletedAt: null }, select: this.accountSelect });
    if (!u) throw new NotFoundException('User not found');
    return this.presentAccount(u);
  }

  // ------------------------------ screen 4: subscriptions, gifts and packages ------------------------------

  async subscriptions(q: AudienceQueryDto) {
    const where: Prisma.SubscriptionWhereInput = {
      ...(q.type ? { user: { role: q.type === 'school' ? Role.SCHOOL_ADMIN : Role.PARENT } } : {}),
      ...(q.search ? { OR: [{ plan: { name: contains(q.search) } }, { user: { name: contains(q.search) } }, { user: { email: contains(q.search) } }] } : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.subscription.findMany({ where, ...paging(q), orderBy: { id: 'desc' }, select: { id: true, status: true, currentPeriodEnd: true, plan: { select: { code: true, name: true, price: true, isFamily: true } }, user: { select: { id: true, name: true, email: true } } } }),
      this.prisma.subscription.count({ where }),
    ]);
    return { data, meta: buildMeta(total, q.page, q.limit) };
  }

  // gift CODES are never returned: whoever sees one could redeem it
  async gifts(q: AudienceQueryDto) {
    const where: Prisma.GiftCardWhereInput = q.search ? { OR: [{ plan: { name: contains(q.search) } }, { recipientName: contains(q.search) }, { purchaser: { name: contains(q.search) } }] } : {};
    const [data, total] = await Promise.all([
      this.prisma.giftCard.findMany({ where, ...paging(q), orderBy: { id: 'desc' }, select: { id: true, status: true, recipientName: true, expiresAt: true, createdAt: true, plan: { select: { code: true, name: true, price: true } }, purchaser: { select: { id: true, name: true } } } }),
      this.prisma.giftCard.count({ where }),
    ]);
    return { data, meta: buildMeta(total, q.page, q.limit) };
  }

  /** All packages, the inactive ones included. */
  async plans(q: AudienceQueryDto) {
    const where: Prisma.PricingPlanWhereInput = {
      ...(q.type ? { kind: q.type === 'school' ? PlanKind.SCHOOL_PACKAGE : { not: PlanKind.SCHOOL_PACKAGE } } : {}),
      ...(q.search ? { name: contains(q.search) } : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.pricingPlan.findMany({ where, ...paging(q), orderBy: [{ isActive: 'desc' }, { id: 'asc' }] }),
      this.prisma.pricingPlan.count({ where }),
    ]);
    return { data, meta: buildMeta(total, q.page, q.limit) };
  }

  /** A package that was ever sold is only deactivated: old orders and subscriptions still point at it. */
  async deletePlan(id: number) {
    const plan = await this.prisma.pricingPlan.findUnique({ where: { id }, select: { _count: { select: { orderItems: true, giftCards: true, subscriptions: true } } } });
    if (!plan) throw new NotFoundException('Plan not found');
    const used = Object.values(plan._count).some((n) => n > 0);
    if (used) await this.prisma.pricingPlan.update({ where: { id }, data: { isActive: false } });
    else await this.prisma.pricingPlan.delete({ where: { id } });
    await this.cache.invalidate('plans');
    return { deleted: !used, deactivated: used };
  }

  // ------------------------------ announcements ------------------------------

  async announce(dto: AnnouncementDto) {
    const roles = dto.audience === 'parents' ? [Role.PARENT] : dto.audience === 'schools' ? [Role.SCHOOL_ADMIN] : [Role.PARENT, Role.SCHOOL_ADMIN];
    const users = await this.prisma.user.findMany({ where: { role: { in: roles }, isBanned: false, deletedAt: null }, select: { id: true } });
    const created = await this.prisma.$transaction(
      (tx) => this.notifications.createMany(tx, users.map((u) => ({ userId: u.id, type: NotificationType.ANNOUNCEMENT, title: dto.title.trim(), body: dto.body.trim() }))),
      TX_OPTIONS,
    );
    await this.notifications.dispatch(created);
    return { recipients: users.length };
  }
}
