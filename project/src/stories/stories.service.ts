import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NotificationType, Role, StoryStatus } from '../common/enums';
import { AuthUser, buildMeta, TX_OPTIONS } from '../common/types';
import { linkCode, randomToken, sha256 } from '../common/utils/crypto.util';
import { addDays } from '../common/utils/query.util';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../common/settings/settings.service';
import { LibraryQueryDto, ListenDto, RateDto } from './dto/story.dto';

const card = {
  id: true,
  title: true,
  durationSeconds: true,
  coverPath: true,
  coverStyle: true,
  publishedAt: true,
  child: { select: { id: true, name: true } },
  reviews: { select: { rating: true }, take: 1 }, // filtered per user below
} satisfies Prisma.StorySelect;

const present = (s: { id: number; coverPath: string | null; reviews?: unknown }) => {
  const { coverPath, reviews: _r, ...rest } = s as typeof s & { coverPath: string | null };
  return { ...rest, coverUrl: coverPath ? `/stories/${s.id}/cover` : null, audioUrl: `/stories/${s.id}/audio` };
};

@Injectable()
export class StoriesService {
  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
    private settings: SettingsService,
  ) {}

  // ------------------------------ library (service 101) ------------------------------

  /** Everything the family owns, newest first, optionally one child's shelf. */
  async library(user: AuthUser, q: LibraryQueryDto) {
    const where: Prisma.StoryWhereInput = {
      ownerId: user.id,
      status: StoryStatus.PUBLISHED,
      ...(q.childId ? { childId: q.childId } : {}),
      ...(q.search ? { title: { contains: q.search, mode: 'insensitive' } } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.story.findMany({
        where,
        select: { ...card, reviews: { where: { userId: user.id }, select: { rating: true }, take: 1 } },
        orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
      }),
      this.prisma.story.count({ where }),
    ]);
    return { data: rows.map((r) => ({ ...present(r), myRating: r.reviews[0]?.rating ?? null })), meta: buildMeta(total, q.page, q.limit) };
  }

  /** Owner (or admin) only. Anybody else gets 404: we never reveal that the story exists. */
  async requireReadable(user: AuthUser, id: number) {
    const story = await this.prisma.story.findFirst({
      where: { id, status: StoryStatus.PUBLISHED, ...(user.role === Role.ADMIN ? {} : { ownerId: user.id }) },
    });
    if (!story) throw new NotFoundException('Story not found');
    return story;
  }

  /** Public short link of a story (the QR on the player page): https://<host>/l/<code> */
  shortUrl(code: string) {
    const base = process.env.SHORT_LINK_BASE_URL || `${(process.env.PUBLIC_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '')}/l`;
    return `${base.replace(/\/$/, '')}/${code}`;
  }

  /** Every story gets its code the first time it is needed (also covers stories published before this feature). */
  async ensureLinkCode(storyId: number): Promise<string> {
    for (let i = 0; i < 5; i++) {
      const cur = await this.prisma.story.findUniqueOrThrow({ where: { id: storyId }, select: { linkCode: true } });
      if (cur.linkCode) return cur.linkCode;
      try {
        const { autoActivateQr } = await this.settings.get();
        await this.prisma.story.updateMany({ where: { id: storyId, linkCode: null }, data: { linkCode: linkCode(), ...(autoActivateQr ? {} : { linkDisabled: true }) } });
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e; // code collision: try another
      }
    }
    throw new ConflictException('Could not create the story link, try again');
  }

  async get(user: AuthUser, id: number) {
    const s = await this.requireReadable(user, id);
    const code = await this.ensureLinkCode(s.id);
    const full = await this.prisma.story.findUniqueOrThrow({
      where: { id: s.id },
      select: {
        ...card,
        isFavorite: true,
        lastPositionSeconds: true,
        createdAt: true,
        chapters: { select: { position: true, title: true, startSeconds: true }, orderBy: { position: 'asc' } },
        request: {
          select: {
            scriptText: true, dedication: true, coverColor: true, nameOnCover: true, locale: true,
            narrator: { select: { id: true, displayName: true, bio: true } },
            music: { select: { name: true } },
            artStyle: { select: { id: true, code: true, name: true } },
            template: { select: { ageMin: true, ageMax: true, category: { select: { id: true, name: true, nameEn: true } } } },
            values: { select: { category: { select: { id: true, name: true, nameEn: true } } } },
          },
        },
      },
    });
    const r = full.request;
    return {
      ...present(full),
      isFavorite: full.isFavorite,
      lastPositionSeconds: full.lastPositionSeconds,
      script: r.scriptText,
      dedication: r.dedication,
      locale: r.locale,
      narrator: r.narrator,
      music: r.music?.name ?? null,
      artStyle: r.artStyle,
      coverColor: r.coverColor,
      theme: r.template.category,
      ageRange: { min: r.template.ageMin, max: r.template.ageMax },
      values: r.values.map((v) => v.category),
      chapters: full.chapters,
      share: { shortUrl: this.shortUrl(code), qrUrl: `/stories/${s.id}/qr.svg`, printableCardUrl: `/stories/${s.id}/card.svg` },
    };
  }

  // ------------------------------ rating ------------------------------

  /** One rating per user per story; the narrator's pre-computed stats are updated in the same transaction. */
  async rate(user: AuthUser, id: number, dto: RateDto) {
    const story = await this.requireReadable(user, id);
    const request = await this.prisma.storyRequest.findUniqueOrThrow({ where: { id: story.requestId }, select: { narratorId: true, narrator: { select: { userId: true } } } });
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        await tx.review.create({ data: { storyId: id, userId: user.id, narratorId: request.narratorId, rating: dto.rating, comment: dto.comment?.trim() } });
        await tx.narrator.update({ where: { id: request.narratorId }, data: { ratingSum: { increment: dto.rating }, ratingCount: { increment: 1 } } });
        return this.notifications.createMany(tx, [
          { userId: request.narrator.userId, type: NotificationType.REVIEW_RECEIVED, title: `New rating: ${dto.rating}/5`, body: dto.comment?.trim() || undefined, data: { storyId: id } },
        ]);
      }, TX_OPTIONS);
      await this.notifications.dispatch(created);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('You already rated this story');
      throw e;
    }
    return { message: 'Thank you for your rating' };
  }

  // ------------------------------ listening analytics ------------------------------

  async listen(user: AuthUser, id: number, dto: ListenDto) {
    await this.requireReadable(user, id);
    let childId: number | null = null;
    if (dto.childId) {
      const child = await this.prisma.child.findFirst({ where: { id: dto.childId, ownerId: user.id }, select: { id: true } });
      childId = child?.id ?? null;
    }
    await this.prisma.listeningEvent.create({ data: { storyId: id, childId, userId: user.id, via: dto.via, seconds: dto.seconds } });
    return { message: 'ok' };
  }

  // ------------------------------ family sharing links ------------------------------

  async createShare(user: AuthUser, id: number, days = 30) {
    const story = await this.requireReadable(user, id);
    if (story.ownerId !== user.id) throw new ForbiddenException('Only the owner can share a story');
    const token = randomToken();
    const share = await this.prisma.storyShare.create({
      data: { storyId: id, createdById: user.id, tokenHash: sha256(token), expiresAt: addDays(new Date(), days) },
      select: { id: true, expiresAt: true },
    });
    // The raw token is shown ONCE (only its hash is stored)
    return { id: share.id, url: `/shared/${token}`, expiresAt: share.expiresAt };
  }

  async listShares(user: AuthUser, id: number) {
    await this.requireReadable(user, id);
    return this.prisma.storyShare.findMany({
      where: { storyId: id, createdById: user.id },
      select: { id: true, expiresAt: true, revokedAt: true, playCount: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async revokeShare(user: AuthUser, shareId: number) {
    const res = await this.prisma.storyShare.updateMany({ where: { id: shareId, createdById: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (res.count === 0) throw new NotFoundException('Share link not found');
    return { message: 'Share link revoked' };
  }

  /** Public: resolve a share token (not revoked, not expired, story published). Counts the open. */
  async resolveShare(token: string) {
    const share = await this.prisma.storyShare.findUnique({
      where: { tokenHash: sha256(token) },
      select: { id: true, expiresAt: true, revokedAt: true, story: { select: { id: true, title: true, durationSeconds: true, coverPath: true, status: true, linkDisabled: true } } },
    });
    if (!share || share.revokedAt || share.expiresAt < new Date() || share.story.linkDisabled || share.story.status !== StoryStatus.PUBLISHED) {
      throw new NotFoundException('This link is invalid or has expired');
    }
    return share;
  }

  async shareAudioPath(token: string): Promise<string> {
    const share = await this.resolveShare(token);
    const s = await this.prisma.story.findUniqueOrThrow({ where: { id: share.story.id }, select: { audioPath: true } });
    return s.audioPath;
  }

  async openShare(token: string) {
    const share = await this.resolveShare(token);
    await this.prisma.storyShare.update({ where: { id: share.id }, data: { playCount: { increment: 1 } } });
    return { title: share.story.title, durationSeconds: share.story.durationSeconds, hasCover: !!share.story.coverPath, audioUrl: `/shared/${token}/audio`, coverUrl: share.story.coverPath ? `/shared/${token}/cover` : null };
  }
}
