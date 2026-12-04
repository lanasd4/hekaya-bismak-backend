import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import * as QRCode from 'qrcode';
import { ListenVia, Role, StoryStatus } from '../common/enums';
import { AuthUser } from '../common/types';
import { linkCode } from '../common/utils/crypto.util';
import { PrismaService } from '../prisma/prisma.service';
import { buildCardSvg } from './card.util';
import { StoriesService } from './stories.service';

/** Favourite, resume position, and the public short link / QR / printable card of a story. */
@Injectable()
export class StoryExtrasService {
  constructor(
    private prisma: PrismaService,
    private stories: StoriesService,
  ) {}

  async setFavorite(user: AuthUser, id: number, favorite: boolean) {
    const s = await this.stories.requireReadable(user, id);
    if (s.ownerId !== user.id) throw new ForbiddenException('Only the owner can do this');
    await this.prisma.story.update({ where: { id }, data: { isFavorite: favorite } });
    return { isFavorite: favorite };
  }

  /** "Continue listening" bar: remembers where the child stopped. */
  async saveProgress(user: AuthUser, id: number, seconds: number) {
    const s = await this.stories.requireReadable(user, id);
    if (s.ownerId !== user.id) throw new ForbiddenException('Only the owner can do this');
    const pos = Math.min(seconds, s.durationSeconds);
    await this.prisma.story.update({ where: { id }, data: { lastPositionSeconds: pos, lastPlayedAt: new Date() } });
    return { lastPositionSeconds: pos };
  }

  /** New short link: the old QR / link stops working at once (e.g. it was shared with the wrong people). */
  async rotateLink(user: AuthUser, id: number) {
    const s = await this.stories.requireReadable(user, id);
    if (s.ownerId !== user.id) throw new ForbiddenException('Only the owner can do this');
    for (let i = 0; i < 5; i++) {
      try {
        await this.prisma.story.update({ where: { id }, data: { linkCode: linkCode() } });
        const code = await this.stories.ensureLinkCode(id);
        return { shortUrl: this.stories.shortUrl(code) };
      } catch (e) {
        if ((e as { code?: string }).code !== 'P2002') throw e;
      }
    }
    throw new ConflictException('Could not create a new link, try again');
  }

  private async qr(url: string) {
    return QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  }

  async qrSvg(user: AuthUser, id: number): Promise<string> {
    await this.stories.requireReadable(user, id);
    return this.qr(this.stories.shortUrl(await this.stories.ensureLinkCode(id)));
  }

  /** Printable A5 card (SVG) with the QR code: the "download ready-to-print card" button. */
  async cardSvg(user: AuthUser, id: number, lang: 'ar' | 'en'): Promise<string> {
    const s = await this.stories.requireReadable(user, id);
    const full = await this.prisma.story.findUniqueOrThrow({ where: { id: s.id }, select: { title: true, request: { select: { coverColor: true, narrator: { select: { displayName: true } } } } } });
    const url = this.stories.shortUrl(await this.stories.ensureLinkCode(id));
    const subtitle = lang === 'ar' ? `بصوت ${full.request.narrator.displayName}` : `Narrated by ${full.request.narrator.displayName}`;
    return buildCardSvg({ title: full.title, subtitle, shortUrl: url, qrSvg: await this.qr(url), lang, accent: full.request.coverColor ?? undefined });
  }

  // ------------------------------ public (the QR / short link) ------------------------------

  async resolveLink(code: string) {
    const s = await this.prisma.story.findUnique({
      where: { linkCode: code },
      select: {
        id: true, title: true, durationSeconds: true, coverPath: true, audioPath: true, status: true, linkDisabled: true,
        chapters: { select: { position: true, title: true, startSeconds: true }, orderBy: { position: 'asc' } },
        request: { select: { narrator: { select: { displayName: true } } } },
      },
    });
    if (!s || s.linkDisabled || s.status !== StoryStatus.PUBLISHED) throw new NotFoundException('This link is not valid');
    return s;
  }

  async openLink(code: string) {
    const s = await this.resolveLink(code);
    await this.prisma.listeningEvent.create({ data: { storyId: s.id, via: ListenVia.QR, seconds: 0 } });
    return {
      title: s.title, durationSeconds: s.durationSeconds, narrator: s.request.narrator.displayName, chapters: s.chapters,
      audioUrl: `/l/${code}/audio`, coverUrl: s.coverPath ? `/l/${code}/cover` : null,
    };
  }
}
