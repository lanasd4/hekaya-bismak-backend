import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { deleteStoredFile } from '../common/files/upload.util';
import { DeliveryStatus, NotificationType, RequestStatus, ReviewStage, Role, StoryStatus, Verdict } from '../common/enums';
import { AuthUser, buildMeta, TX_OPTIONS } from '../common/types';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { QueueQueryDto } from './dto/production.dto';

const queueSelect = {
  id: true,
  status: true,
  durationMinutes: true,
  locale: true,
  submittedAt: true,
  template: { select: { id: true, title: true } },
  narrator: { select: { id: true, displayName: true } },
  story: { select: { id: true, status: true } },
} satisfies Prisma.StoryRequestSelect;

/**
 * The production line:  script_review --(editor approves script)--> recording --(narrator uploads audio)-->
 * audio_review --(editor approves)--> ready.  A rejected audio goes back to `recording`.
 * Every transition is a conditional UPDATE (`where status = <expected>`), so two staff members clicking at the same
 * time cannot move a request twice. Every decision is appended to quality_reviews (who / when / why).
 */
@Injectable()
export class ProductionService {
  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
  ) {}

  private isEditor = (u: AuthUser) => u.role === Role.EDITOR || u.role === Role.ADMIN;

  private async narratorOf(user: AuthUser) {
    const n = await this.prisma.narrator.findUnique({ where: { userId: user.id } });
    if (!n) throw new ForbiddenException('This account has no narrator profile');
    return n;
  }

  // ------------------------------ queues ------------------------------

  async queue(user: AuthUser, q: QueueQueryDto) {
    let where: Prisma.StoryRequestWhereInput;
    if (this.isEditor(user)) {
      where = { status: q.status ?? { in: [RequestStatus.SCRIPT_REVIEW, RequestStatus.AUDIO_REVIEW] } };
    } else {
      const n = await this.narratorOf(user);
      where = { narratorId: n.id, status: RequestStatus.RECORDING }; // a narrator only sees HIS recording jobs
    }
    const [data, total] = await this.prisma.$transaction([
      this.prisma.storyRequest.findMany({ where, select: queueSelect, orderBy: { submittedAt: 'asc' }, skip: (q.page - 1) * q.limit, take: q.limit }),
      this.prisma.storyRequest.count({ where }),
    ]);
    return { data, meta: buildMeta(total, q.page, q.limit) };
  }

  /** Staff view of one job: the script, the personalization values and the music. */
  async job(user: AuthUser, id: number) {
    const r = await this.prisma.storyRequest.findUnique({
      where: { id },
      select: {
        ...queueSelect,
        fields: true,
        dedication: true,
        scriptText: true,
        music: { select: { id: true, name: true, filePath: true } },
        artStyle: { select: { id: true, code: true, name: true } },
        coverColor: true,
        nameOnCover: true,
        values: { select: { category: { select: { id: true, name: true, nameEn: true } } } },
        reviews: { select: { stage: true, verdict: true, note: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
        narrator: { select: { id: true, displayName: true, userId: true } },
      },
    });
    if (!r) throw new NotFoundException('Job not found');
    if (!this.isEditor(user) && r.narrator.userId !== user.id) throw new NotFoundException('Job not found');
    return { ...r, values: r.values.map((v) => v.category) };
  }

  // ------------------------------ script (editor) ------------------------------

  async editScript(id: number, scriptText: string) {
    const res = await this.prisma.storyRequest.updateMany({ where: { id, status: RequestStatus.SCRIPT_REVIEW }, data: { scriptText } });
    if (res.count === 0) throw new ConflictException('The script can only be edited while it is in script review');
    return { message: 'Script updated' };
  }

  async approveScript(user: AuthUser, id: number, note?: string) {
    const created = await this.prisma.$transaction(async (tx) => {
      const flipped = await tx.storyRequest.updateMany({ where: { id, status: RequestStatus.SCRIPT_REVIEW }, data: { status: RequestStatus.RECORDING } });
      if (flipped.count === 0) throw new ConflictException('Request is not waiting for script review');
      await tx.qualityReview.create({ data: { requestId: id, reviewerId: user.id, stage: ReviewStage.SCRIPT, verdict: Verdict.APPROVED, note } });
      const req = await tx.storyRequest.findUniqueOrThrow({ where: { id }, select: { template: { select: { title: true } }, narrator: { select: { userId: true } } } });
      return this.notifications.createMany(tx, [
        { userId: req.narrator.userId, type: NotificationType.SCRIPT_APPROVED, title: 'A new story is ready for recording', body: req.template.title, data: { requestId: id } },
      ]);
    }, TX_OPTIONS);
    await this.notifications.dispatch(created);
    return { message: 'Script approved: sent to the narrator' };
  }

  // ------------------------------ audio (narrator) ------------------------------

  /** Narrator uploads (or re-uploads after a rejection) the recording. */
  async uploadAudio(user: AuthUser, id: number, file: Express.Multer.File, durationSeconds: number) {
    const narrator = await this.narratorOf(user);
    const req = await this.prisma.storyRequest.findFirst({
      where: { id, narratorId: narrator.id },
      select: { id: true, ownerId: true, childId: true, fields: true, template: { select: { title: true } }, story: { select: { id: true, audioPath: true } } },
    });
    if (!req) throw new NotFoundException('Job not found');

    const childName = String((req.fields as Record<string, unknown>)?.child_name ?? '').slice(0, 40);
    const title = childName ? `${childName} - ${req.template.title}` : req.template.title;
    const audioPath = `/uploads/audio/${file.filename}`;
    const editors = await this.prisma.user.findMany({ where: { role: Role.EDITOR, isBanned: false }, select: { id: true } });

    const created = await this.prisma.$transaction(async (tx) => {
      const flipped = await tx.storyRequest.updateMany({ where: { id, narratorId: narrator.id, status: RequestStatus.RECORDING }, data: { status: RequestStatus.AUDIO_REVIEW } });
      if (flipped.count === 0) throw new ConflictException('This job is not waiting for a recording');
      await tx.story.upsert({
        where: { requestId: id },
        create: { requestId: id, ownerId: req.ownerId, childId: req.childId, title, audioPath, durationSeconds },
        update: { audioPath, durationSeconds, status: StoryStatus.PENDING_REVIEW },
      });
      return this.notifications.createMany(
        tx,
        editors.map((e) => ({ userId: e.id, type: NotificationType.AUDIO_SUBMITTED, title: 'Audio waiting for review', body: title, data: { requestId: id } })),
      );
    }, TX_OPTIONS);
    if (req.story) await deleteStoredFile(req.story.audioPath); // the replaced (rejected) take
    await this.notifications.dispatch(created);
    return { message: 'Audio uploaded: waiting for editor review' };
  }

  // ------------------------------ audio review (editor) ------------------------------

  async approveAudio(user: AuthUser, id: number, note?: string) {
    const created = await this.prisma.$transaction(async (tx) => {
      const flipped = await tx.storyRequest.updateMany({ where: { id, status: RequestStatus.AUDIO_REVIEW }, data: { status: RequestStatus.READY } });
      if (flipped.count === 0) throw new ConflictException('Request is not waiting for audio review');
      const story = await tx.story.update({ where: { requestId: id }, data: { status: StoryStatus.PUBLISHED, publishedAt: new Date() } });
      await tx.qualityReview.create({ data: { requestId: id, reviewerId: user.id, stage: ReviewStage.AUDIO, verdict: Verdict.APPROVED, note } });
      const req = await tx.storyRequest.findUniqueOrThrow({ where: { id }, select: { ownerId: true, narratorId: true } });
      await tx.narrator.update({ where: { id: req.narratorId }, data: { completedCount: { increment: 1 } } });
      await tx.subscriptionDelivery.updateMany({ where: { requestId: id }, data: { status: DeliveryStatus.DELIVERED, deliveredAt: new Date() } });
      return this.notifications.createMany(tx, [
        { userId: req.ownerId, type: NotificationType.STORY_READY, title: 'Your story is ready! 🎧', body: story.title, data: { storyId: story.id }, email: true },
      ]);
    }, TX_OPTIONS);
    await this.notifications.dispatch(created);
    return { message: 'Story published' };
  }

  async rejectAudio(user: AuthUser, id: number, note: string) {
    const created = await this.prisma.$transaction(async (tx) => {
      const flipped = await tx.storyRequest.updateMany({ where: { id, status: RequestStatus.AUDIO_REVIEW }, data: { status: RequestStatus.RECORDING } });
      if (flipped.count === 0) throw new ConflictException('Request is not waiting for audio review');
      await tx.story.update({ where: { requestId: id }, data: { status: StoryStatus.REJECTED } });
      await tx.qualityReview.create({ data: { requestId: id, reviewerId: user.id, stage: ReviewStage.AUDIO, verdict: Verdict.REJECTED, note } });
      const req = await tx.storyRequest.findUniqueOrThrow({ where: { id }, select: { narrator: { select: { userId: true } } } });
      return this.notifications.createMany(tx, [
        { userId: req.narrator.userId, type: NotificationType.AUDIO_REJECTED, title: 'Please re-record a story', body: note, data: { requestId: id } },
      ]);
    }, TX_OPTIONS);
    await this.notifications.dispatch(created);
    return { message: 'Audio sent back to the narrator' };
  }

  // ------------------------------ cover (editor / illustrator) ------------------------------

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

  /** Staff listening for review: editors/admin any story in review, the narrator only his own recording. */
  async audioPathForStaff(user: AuthUser, requestId: number): Promise<string> {
    const story = await this.prisma.story.findUnique({ where: { requestId }, select: { audioPath: true, request: { select: { narrator: { select: { userId: true } } } } } });
    if (!story) throw new NotFoundException('No audio uploaded yet');
    if (!this.isEditor(user) && story.request.narrator.userId !== user.id) throw new NotFoundException('No audio uploaded yet');
    return story.audioPath;
  }

}
