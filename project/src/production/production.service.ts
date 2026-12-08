import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { promises as fs } from 'fs';
import { basename, join } from 'path';
import { AppCache } from '../common/cache/app-cache.service';
import { MAX_REGENERATIONS, MAX_RETRIES } from '../common/config/automation.config';
import { deleteStoredFile, toDiskPath } from '../common/files/upload.util';
import { DeliveryStatus, FailedStage, NotificationType, RequestKind, RequestStatus, ReviewStage, StoryStatus, Verdict } from '../common/enums';
import { AuthUser, buildMeta, TX_OPTIONS } from '../common/types';
import { renderScript, PersonalizationFields } from '../common/utils/template.util';
import { CreditsService } from '../credits/credits.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { QueueQueryDto } from './dto/production.dto';

const queueSelect = {
  id: true,
  status: true,
  kind: true,
  failedStage: true,
  failureReason: true,
  attempts: true,
  claimedAt: true,
  durationMinutes: true,
  locale: true,
  submittedAt: true,
  template: { select: { id: true, title: true } },
  narrator: { select: { id: true, displayName: true } },
  story: { select: { id: true, status: true } },
} satisfies Prisma.StoryRequestSelect;

/**
 * The production line (the automation does the generating, people review):
 *
 *   pending -> generating_script -> script_review -> generating_media -> media_review -> published
 *                                       |  regenerate: back to pending      |  reject: back to generating_media
 *   failed (with the stage and the reason) -> retry -> the stage that failed        cancelled (credit returned)
 *
 * Every transition is a conditional UPDATE (`where status = <expected>`), so two reviewers clicking at the same time
 * cannot move a request twice. Every decision is appended to quality_reviews (who / when / why).
 */
@Injectable()
export class ProductionService {
  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
    private credits: CreditsService,
    private cache: AppCache,
  ) {}

  // ------------------------------ queue and detail ------------------------------

  /** Every reviewer sees every request. Default view: what waits for a human (script review, media review, failed). */
  async queue(q: QueueQueryDto) {
    const where: Prisma.StoryRequestWhereInput = {
      status: q.status ?? { in: [RequestStatus.SCRIPT_REVIEW, RequestStatus.MEDIA_REVIEW, RequestStatus.FAILED] },
      ...(q.kind ? { kind: q.kind } : {}),
    };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.storyRequest.findMany({ where, select: queueSelect, orderBy: { submittedAt: 'asc' }, skip: (q.page - 1) * q.limit, take: q.limit }),
      this.prisma.storyRequest.count({ where }),
    ]);
    return { data, meta: buildMeta(total, q.page, q.limit) };
  }

  /** Reviewer view of one request: the script, the personalization values, the media and the history. */
  async job(id: number) {
    const r = await this.prisma.storyRequest.findUnique({
      where: { id },
      select: {
        ...queueSelect,
        fields: true,
        dedication: true,
        scriptText: true,
        regenNote: true,
        scriptRegens: true,
        mediaRegens: true,
        retries: true,
        audioDuration: true,
        audioPath: true,
        coverPath: true,
        music: { select: { id: true, name: true } },
        artStyle: { select: { id: true, code: true, name: true } },
        coverColor: true,
        nameOnCover: true,
        values: { select: { category: { select: { id: true, name: true, nameEn: true } } } },
        reviews: { select: { stage: true, verdict: true, note: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
        narrator: { select: { id: true, displayName: true, voiceId: true } },
      },
    });
    if (!r) throw new NotFoundException('Request not found');
    const { audioPath, coverPath, ...rest } = r;
    return {
      ...rest,
      values: r.values.map((v) => v.category),
      media: {
        audioUrl: audioPath ? `/production/requests/${id}/audio` : null,
        coverUrl: coverPath ? `/production/requests/${id}/cover` : null,
        durationSeconds: r.audioDuration,
      },
      regenerationsLeft: { script: Math.max(0, MAX_REGENERATIONS() - r.scriptRegens), media: Math.max(0, MAX_REGENERATIONS() - r.mediaRegens) },
    };
  }

  // ------------------------------ script review ------------------------------

  async editScript(id: number, scriptText: string) {
    const res = await this.prisma.storyRequest.updateMany({ where: { id, status: RequestStatus.SCRIPT_REVIEW }, data: { scriptText } });
    if (res.count === 0) throw new ConflictException('The script can only be edited while it is in script review');
    return { message: 'Script updated' };
  }

  async approveScript(user: AuthUser, id: number, note?: string) {
    await this.prisma.$transaction(async (tx) => {
      const flipped = await tx.storyRequest.updateMany({
        where: { id, status: RequestStatus.SCRIPT_REVIEW, scriptText: { not: null } },
        data: { status: RequestStatus.GENERATING_MEDIA, claimedAt: null, attempts: 0, regenNote: null },
      });
      if (flipped.count === 0) throw new ConflictException('Request is not waiting for script review');
      await tx.qualityReview.create({ data: { requestId: id, reviewerId: user.id, stage: ReviewStage.SCRIPT, verdict: Verdict.APPROVED, note } });
    }, TX_OPTIONS);
    return { message: 'Script approved: the audio and the cover are being generated' };
  }

  /** "Write it again": back to the queue with the reviewer's note. Limited, because every run costs money. */
  async regenerateScript(user: AuthUser, id: number, note: string) {
    await this.prisma.$transaction(async (tx) => {
      const flipped = await tx.storyRequest.updateMany({
        where: { id, status: RequestStatus.SCRIPT_REVIEW, scriptRegens: { lt: MAX_REGENERATIONS() } },
        data: { status: RequestStatus.PENDING, claimedAt: null, attempts: 0, regenNote: note, scriptRegens: { increment: 1 } },
      });
      if (flipped.count === 0) await this.explainNoChange(tx, id, RequestStatus.SCRIPT_REVIEW, 'script review');
      await tx.qualityReview.create({ data: { requestId: id, reviewerId: user.id, stage: ReviewStage.SCRIPT, verdict: Verdict.REJECTED, note } });
    }, TX_OPTIONS);
    return { message: 'Sent back to be written again' };
  }

  // ------------------------------ media review ------------------------------

  /**
   * Approve = publish. A customer story is created in the owner's library; a sample request becomes an active
   * sample story of the home page (its files move to the public folder).
   */
  async approveMedia(user: AuthUser, id: number, note?: string) {
    const req = await this.prisma.storyRequest.findUnique({
      where: { id },
      select: { status: true, kind: true, ownerId: true, childId: true, narratorId: true, fields: true, locale: true, audioPath: true, coverPath: true, audioDuration: true, template: { select: { title: true, summary: true } } },
    });
    if (!req) throw new NotFoundException('Request not found');
    if (req.status !== RequestStatus.MEDIA_REVIEW || !req.audioPath || !req.coverPath) throw new ConflictException('Request is not waiting for media review');

    const fields = (req.fields ?? {}) as PersonalizationFields;
    const locale = req.locale as 'ar' | 'en';
    const duration = req.audioDuration ?? 60;
    const isSample = req.kind === RequestKind.SAMPLE;
    const childName = String(fields.child_name ?? '').slice(0, 40);
    const title = childName ? `${childName} - ${req.template.title}` : req.template.title;

    // sample files become public: move them before the transaction, and back if it fails
    const moved = isSample ? { audio: await this.toShowcase(req.audioPath), cover: await this.toShowcase(req.coverPath) } : null;
    let notifications: Awaited<ReturnType<NotificationsService['createMany']>> = [];
    try {
      notifications = await this.prisma.$transaction(async (tx) => {
        const flipped = await tx.storyRequest.updateMany({ where: { id, status: RequestStatus.MEDIA_REVIEW }, data: { status: RequestStatus.PUBLISHED, claimedAt: null } });
        if (flipped.count === 0) throw new ConflictException('Request is not waiting for media review');
        await tx.qualityReview.create({ data: { requestId: id, reviewerId: user.id, stage: ReviewStage.AUDIO, verdict: Verdict.APPROVED, note } });
        await tx.narrator.update({ where: { id: req.narratorId }, data: { completedCount: { increment: 1 } } });

        if (isSample) {
          await tx.sampleStory.create({
            data: { title: renderScript(req.template.title, fields, locale), description: renderScript(req.template.summary ?? '', fields, locale) || null, durationSeconds: duration, audioUrl: moved!.audio, coverUrl: moved!.cover },
          });
          return [];
        }
        const story = await tx.story.upsert({
          where: { requestId: id },
          create: { requestId: id, ownerId: req.ownerId, childId: req.childId, title, audioPath: req.audioPath!, coverPath: req.coverPath, durationSeconds: duration, status: StoryStatus.PUBLISHED, publishedAt: new Date() },
          update: { audioPath: req.audioPath!, coverPath: req.coverPath, durationSeconds: duration, status: StoryStatus.PUBLISHED, publishedAt: new Date() },
        });
        await tx.subscriptionDelivery.updateMany({ where: { requestId: id }, data: { status: DeliveryStatus.DELIVERED, deliveredAt: new Date() } });
        return this.notifications.createMany(tx, [
          { userId: req.ownerId, type: NotificationType.STORY_READY, title: 'Your story is ready! 🎧', body: story.title, data: { storyId: story.id }, email: true },
        ]);
      }, TX_OPTIONS);
    } catch (e) {
      if (moved) await this.restoreFromShowcase(req, moved);
      throw e;
    }
    if (isSample) {
      await this.prisma.storyRequest.update({ where: { id }, data: { audioPath: moved!.audio, coverPath: moved!.cover } });
      await this.cache.invalidate('samples');
    }
    await this.notifications.dispatch(notifications);
    return { message: isSample ? 'Published as a home page sample' : 'Story published' };
  }

  /** "Make it again": back to the automation with a note. Limited like the script. */
  async rejectMedia(user: AuthUser, id: number, note: string) {
    await this.prisma.$transaction(async (tx) => {
      const flipped = await tx.storyRequest.updateMany({
        where: { id, status: RequestStatus.MEDIA_REVIEW, mediaRegens: { lt: MAX_REGENERATIONS() } },
        data: { status: RequestStatus.GENERATING_MEDIA, claimedAt: null, attempts: 0, regenNote: note, mediaRegens: { increment: 1 } },
      });
      if (flipped.count === 0) await this.explainNoChange(tx, id, RequestStatus.MEDIA_REVIEW, 'media review');
      await tx.qualityReview.create({ data: { requestId: id, reviewerId: user.id, stage: ReviewStage.AUDIO, verdict: Verdict.REJECTED, note } });
    }, TX_OPTIONS);
    return { message: 'Sent back to be generated again' };
  }

  // ------------------------------ failed requests ------------------------------

  /** Retry from the stage that failed. After MAX_RETRIES the request has to be cancelled instead. */
  async retry(id: number) {
    const where = { id, status: RequestStatus.FAILED, retries: { lt: MAX_RETRIES() } };
    const common = { claimedAt: null, attempts: 0, failureReason: null, failedStage: null, retries: { increment: 1 } };
    const redone = await this.prisma.$transaction(async (tx) => {
      const script = await tx.storyRequest.updateMany({ where: { ...where, failedStage: FailedStage.SCRIPT }, data: { ...common, status: RequestStatus.PENDING } });
      if (script.count) return script.count;
      const media = await tx.storyRequest.updateMany({ where: { ...where, failedStage: FailedStage.MEDIA }, data: { ...common, status: RequestStatus.GENERATING_MEDIA } });
      return media.count;
    }, TX_OPTIONS);
    if (redone === 0) {
      const r = await this.prisma.storyRequest.findUnique({ where: { id }, select: { status: true, retries: true } });
      if (!r) throw new NotFoundException('Request not found');
      if (r.status !== RequestStatus.FAILED) throw new ConflictException('Only a failed request can be retried');
      throw new ConflictException(`Retried ${r.retries} times already: cancel it so the credit goes back`);
    }
    return { message: 'Retrying from the stage that failed' };
  }

  /** Staff cancel: nothing is lost for the customer, the credit goes back and the owner is told. */
  async cancel(id: number, reason?: string) {
    const files: (string | null)[] = [];
    const notifications = await this.prisma.$transaction(async (tx) => {
      const req = await tx.storyRequest.findUnique({ where: { id }, select: { ownerId: true, kind: true, creditId: true, audioPath: true, coverPath: true, template: { select: { title: true } }, delivery: { select: { id: true } } } });
      if (!req) throw new NotFoundException('Request not found');
      const res = await tx.storyRequest.updateMany({
        where: { id, status: { in: [RequestStatus.PENDING, RequestStatus.SCRIPT_REVIEW, RequestStatus.MEDIA_REVIEW, RequestStatus.FAILED] } },
        data: { status: RequestStatus.CANCELLED, claimedAt: null, audioPath: null, coverPath: null },
      });
      if (res.count === 0) throw new ConflictException('This request is being generated or is already finished: it cannot be cancelled now');
      await this.credits.refund(tx, req.creditId);
      if (req.delivery) await tx.subscriptionDelivery.update({ where: { id: req.delivery.id }, data: { status: DeliveryStatus.SKIPPED } });
      files.push(req.audioPath, req.coverPath);
      if (req.kind === RequestKind.SAMPLE) return [];
      return this.notifications.createMany(tx, [
        { userId: req.ownerId, type: NotificationType.REQUEST_CANCELLED, title: 'Your story request was cancelled', body: reason ?? (req.creditId ? 'The credit was returned to you.' : req.template.title), data: { requestId: id }, email: true },
      ]);
    }, TX_OPTIONS);
    await Promise.all(files.map((f) => deleteStoredFile(f)));
    await this.notifications.dispatch(notifications);
    return { message: 'Request cancelled' };
  }

  // ------------------------------ preview of the generated media (staff) ------------------------------

  async audioPathForStaff(requestId: number): Promise<string> {
    const r = await this.prisma.storyRequest.findUnique({ where: { id: requestId }, select: { audioPath: true } });
    if (!r?.audioPath) throw new NotFoundException('No audio generated yet');
    return r.audioPath;
  }

  async coverPathForStaff(requestId: number): Promise<string> {
    const r = await this.prisma.storyRequest.findUnique({ where: { id: requestId }, select: { coverPath: true } });
    if (!r?.coverPath) throw new NotFoundException('No cover generated yet');
    return r.coverPath;
  }

  // ------------------------------ after publishing ------------------------------

  async setCover(storyId: number, file: Express.Multer.File, style?: string) {
    const story = await this.prisma.story.findUnique({ where: { id: storyId }, select: { coverPath: true } });
    if (!story) throw new NotFoundException('Story not found');
    const coverPath = `/uploads/covers/${file.filename}`;
    await this.prisma.story.update({ where: { id: storyId }, data: { coverPath, coverStyle: style?.trim() || null } });
    await deleteStoredFile(story.coverPath);
    return { coverPath: `/stories/${storyId}/cover` };
  }

  /** Replaces the scenes of a story. Start times must increase and stay inside the recording. */
  async setChapters(storyId: number, chapters: { title: string; startSeconds: number }[]) {
    const story = await this.prisma.story.findUnique({ where: { id: storyId }, select: { durationSeconds: true } });
    if (!story) throw new NotFoundException('Story not found');
    chapters.forEach((c, i) => {
      if (c.startSeconds >= story.durationSeconds) throw new BadRequestException(`Chapter ${i + 1} starts after the end of the story (${story.durationSeconds}s)`);
      if (i > 0 && c.startSeconds <= chapters[i - 1].startSeconds) throw new BadRequestException('Chapter start times must be increasing');
    });
    await this.prisma.$transaction([
      this.prisma.storyChapter.deleteMany({ where: { storyId } }),
      this.prisma.storyChapter.createMany({ data: chapters.map((c, i) => ({ storyId, position: i + 1, title: c.title.trim(), startSeconds: c.startSeconds })) }),
    ]);
    return { message: 'Chapters saved', count: chapters.length };
  }

  // ------------------------------ helpers ------------------------------

  /** A conditional update changed nothing: say why (wrong state, or the regeneration limit was reached). */
  private async explainNoChange(tx: Prisma.TransactionClient, id: number, expected: string, label: string): Promise<never> {
    const r = await tx.storyRequest.findUnique({ where: { id }, select: { status: true } });
    if (!r) throw new NotFoundException('Request not found');
    if (r.status === expected) throw new ConflictException(`Regeneration limit reached (${MAX_REGENERATIONS()}): approve it or cancel the request`);
    throw new ConflictException(`Request is not waiting for ${label}`);
  }

  private async toShowcase(path: string): Promise<string> {
    const from = toDiskPath(path);
    if (!from) throw new BadRequestException('Invalid file path');
    const name = basename(from);
    const to = join(process.cwd(), 'uploads', 'showcase', name);
    await fs.mkdir(join(process.cwd(), 'uploads', 'showcase'), { recursive: true });
    await fs.rename(from, to);
    return `/uploads/showcase/${name}`;
  }

  private async restoreFromShowcase(req: { audioPath: string | null; coverPath: string | null }, moved: { audio: string; cover: string }) {
    for (const [original, now] of [[req.audioPath, moved.audio], [req.coverPath, moved.cover]] as const) {
      const from = toDiskPath(now);
      const to = original ? toDiskPath(original) : null;
      if (from && to) await fs.rename(from, to).catch(() => undefined);
    }
  }
}
