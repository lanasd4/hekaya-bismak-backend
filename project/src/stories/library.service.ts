import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CreditSource, RequestStatus, StoryStatus, SubscriptionStatus } from '../common/enums';
import { buildMeta } from '../common/types';
import { PrismaService } from '../prisma/prisma.service';
import { LibraryFeedQueryDto } from './dto/story.dto';

const PHASES = 6; // 1 draft · 2 script review · 3 recording · 4 audio review · 5 cover pending · 6 done

/**
 * The "My library" page in one place: summary numbers for the header card, and ONE list that mixes finished stories
 * and stories still in production (they are the same requests at different stages), with counts for the tabs.
 */
@Injectable()
export class LibraryService {
  constructor(private prisma: PrismaService) {}

  async summary(userId: number) {
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const [sub, children, listened, thisMonth, credits, ready, favorites] = await Promise.all([
      this.prisma.subscription.findFirst({
        where: { userId, status: { in: [SubscriptionStatus.ACTIVE, SubscriptionStatus.PAUSED] } },
        orderBy: { currentPeriodEnd: 'desc' },
        select: { status: true, currentPeriodEnd: true, plan: { select: { name: true, kind: true, storiesIncluded: true, isFamily: true } } },
      }),
      this.prisma.child.count({ where: { ownerId: userId, deletedAt: null } }),
      this.prisma.listeningEvent.aggregate({ where: { userId }, _sum: { seconds: true } }),
      this.prisma.storyRequest.count({ where: { ownerId: userId, submittedAt: { gte: monthStart }, status: { not: RequestStatus.CANCELLED } } }),
      this.prisma.credit.aggregate({ where: { userId, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }, _sum: { granted: true, used: true } }),
      this.prisma.story.count({ where: { ownerId: userId, status: StoryStatus.PUBLISHED } }),
      this.prisma.story.count({ where: { ownerId: userId, status: StoryStatus.PUBLISHED, isFavorite: true } }),
    ]);
    const quota = await this.prisma.credit.findFirst({
      where: { userId, source: CreditSource.SUBSCRIPTION, expiresAt: { gt: now } },
      orderBy: { createdAt: 'desc' },
      select: { granted: true, used: true, expiresAt: true },
    });
    const granted = credits._sum.granted ?? 0;
    const used = credits._sum.used ?? 0;
    return {
      plan: sub ? { name: sub.plan.name, kind: sub.plan.kind, status: sub.status, renewsAt: sub.currentPeriodEnd, isFamily: sub.plan.isFamily } : null,
      monthlyQuota: quota ? { used: quota.used, granted: quota.granted, resetsAt: quota.expiresAt } : null,
      children,
      listeningMinutes: Math.floor((listened._sum.seconds ?? 0) / 60),
      storiesThisMonth: thisMonth,
      storiesReady: ready,
      favorites,
      credits: { granted, used, remaining: granted - used, usedPercent: granted ? Math.round((used / granted) * 100) : 0 },
    };
  }

  async feed(userId: number, q: LibraryFeedQueryDto) {
    const where: Prisma.StoryRequestWhereInput = { ownerId: userId, status: { not: RequestStatus.CANCELLED }, ...(q.childId ? { childId: q.childId } : {}) };
    const rows = await this.prisma.storyRequest.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 500, // a family library: hundreds at most
      select: {
        id: true, status: true, failedStage: true, durationMinutes: true, createdAt: true,
        child: { select: { id: true, name: true } },
        template: { select: { title: true, category: { select: { name: true, nameEn: true } } } },
        narrator: { select: { id: true, displayName: true } },
        music: { select: { name: true } },
        artStyle: { select: { name: true } },
        credit: { select: { source: true } },
        story: { select: { id: true, title: true, durationSeconds: true, coverPath: true, isFavorite: true, lastPositionSeconds: true, publishedAt: true, status: true } },
      },
    });

    let cards = rows.map((r) => {
      const published = r.story?.status === StoryStatus.PUBLISHED;
      // 1 draft | 2 queued / writing the script | 3 script review | 4 making audio + cover | 5 final review | 6 published
      const stageOf = (st: string) => (st === 'script' ? 2 : 4);
      const phase =
        r.status === RequestStatus.DRAFT ? 1
        : r.status === RequestStatus.PENDING || r.status === RequestStatus.GENERATING_SCRIPT ? 2
        : r.status === RequestStatus.SCRIPT_REVIEW ? 3
        : r.status === RequestStatus.GENERATING_MEDIA ? 4
        : r.status === RequestStatus.MEDIA_REVIEW ? 5
        : r.status === RequestStatus.PUBLISHED ? 6
        : stageOf(r.failedStage ?? 'script'); // failed: stays on the stage that failed
      const title = r.story?.title ?? `${r.child?.name ?? ''} - ${r.template.title}`.replace(/^ - /, '');
      return {
        requestId: r.id,
        storyId: published ? r.story!.id : null,
        title,
        childId: r.child?.id ?? null,
        childName: r.child?.name ?? null,
        narrator: r.narrator,
        theme: r.template.category,
        music: r.music?.name ?? null,
        artStyle: r.artStyle?.name ?? null,
        durationMinutes: r.durationMinutes,
        durationSeconds: published ? r.story!.durationSeconds : null,
        coverUrl: published && r.story!.coverPath ? `/stories/${r.story!.id}/cover` : null,
        status: r.status,
        phase,
        phaseTotal: PHASES,
        completed: phase === PHASES,
        playable: published,
        isFavorite: !!r.story?.isFavorite,
        gifted: r.credit?.source === CreditSource.GIFT,
        progressPercent: published && r.story!.durationSeconds ? Math.min(100, Math.round((r.story!.lastPositionSeconds / r.story!.durationSeconds) * 100)) : 0,
        createdAt: r.createdAt,
        publishedAt: r.story?.publishedAt ?? null,
      };
    });

    const needle = q.search?.trim().toLowerCase();
    if (needle) cards = cards.filter((c) => [c.title, c.childName, c.narrator.displayName].some((x) => x?.toLowerCase().includes(needle)));

    // counts for the tabs ignore the status filter (so the tabs always show every number)
    const counts = { all: cards.length, completed: cards.filter((c) => c.completed).length, inProduction: cards.filter((c) => !c.completed).length, favorites: cards.filter((c) => c.isFavorite).length, purchased: cards.filter((c) => !c.gifted).length, gifted: cards.filter((c) => c.gifted).length };

    if (q.status === 'completed') cards = cards.filter((c) => c.completed);
    else if (q.status === 'in_production') cards = cards.filter((c) => !c.completed);
    else if (q.status === 'favorites') cards = cards.filter((c) => c.isFavorite);
    else if (q.status === 'purchased') cards = cards.filter((c) => !c.gifted);
    else if (q.status === 'gifted') cards = cards.filter((c) => c.gifted);

    const sort = q.sort ?? 'newest';
    cards.sort((a, b) =>
      sort === 'oldest' ? +a.createdAt - +b.createdAt
        : sort === 'title' ? a.title.localeCompare(b.title)
        : sort === 'duration' ? (b.durationSeconds ?? b.durationMinutes * 60) - (a.durationSeconds ?? a.durationMinutes * 60)
        : +b.createdAt - +a.createdAt);

    const total = cards.length;
    const data = cards.slice((q.page - 1) * q.limit, q.page * q.limit);
    return { data, meta: { ...buildMeta(total, q.page, q.limit), counts } };
  }
}
