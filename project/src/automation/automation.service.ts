import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { LEASE_MINUTES, MAX_ATTEMPTS, REVIEWER_ROLES } from '../common/config/automation.config';
import { deleteStoredFile } from '../common/files/upload.util';
import { FailedStage, NotificationType, RequestStatus } from '../common/enums';
import { TX_OPTIONS } from '../common/types';
import { PersonalizationFields, renderScript } from '../common/utils/template.util';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';

type Stage = 'script' | 'media';

// Everything the automation needs, and nothing else: no age, no parent, no contact data.
const payloadSelect = {
  id: true,
  status: true,
  kind: true,
  locale: true,
  durationMinutes: true,
  fields: true,
  attempts: true,
  scriptText: true,
  regenNote: true,
  coverColor: true,
  nameOnCover: true,
  scriptRegens: true,
  mediaRegens: true,
  template: { select: { id: true, title: true, summary: true, body: true } },
  narrator: { select: { id: true, displayName: true, dialect: true, voiceId: true } },
  music: { select: { id: true, name: true, mood: true } },
  artStyle: { select: { id: true, code: true, name: true, description: true } },
  values: { select: { category: { select: { name: true, nameEn: true } } } },
} satisfies Prisma.StoryRequestSelect;

/** What the automation (n8n) is allowed to do: take work, hand in a script, hand in audio + cover, report a failure. */
@Injectable()
export class AutomationService {
  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
  ) {}

  // ------------------------------ claim ------------------------------

  /**
   * Hands out work. ONE statement picks the rows with FOR UPDATE SKIP LOCKED and marks them as owned (claimed_at, attempts),
   * so two workflows asking at the same moment can never receive the same request. A run that disappeared keeps its
   * request only for the lease; after that the request is handed to another run, and after MAX_ATTEMPTS it fails.
   */
  async claim(stage: Stage, limit = 1) {
    await this.failExhausted();
    const lease = LEASE_MINUTES();
    const rows =
      stage === 'script'
        ? await this.prisma.$queryRaw<{ id: number }[]>(Prisma.sql`
            UPDATE story_requests SET status = 'generating_script', claimed_at = now(), attempts = attempts + 1
            WHERE id IN (
              SELECT id FROM story_requests
              WHERE status = 'pending' OR (status = 'generating_script' AND claimed_at < now() - make_interval(mins => ${lease}::int))
              ORDER BY submitted_at ASC, id ASC LIMIT ${limit}::int FOR UPDATE SKIP LOCKED)
            RETURNING id`)
        : await this.prisma.$queryRaw<{ id: number }[]>(Prisma.sql`
            UPDATE story_requests SET claimed_at = now(), attempts = attempts + 1
            WHERE id IN (
              SELECT id FROM story_requests
              WHERE status = 'generating_media' AND (claimed_at IS NULL OR claimed_at < now() - make_interval(mins => ${lease}::int))
              ORDER BY submitted_at ASC, id ASC LIMIT ${limit}::int FOR UPDATE SKIP LOCKED)
            RETURNING id`);
    const items = await Promise.all(rows.map((r) => this.get(r.id, stage)));
    return { stage, leaseMinutes: lease, items };
  }

  /** Requests whose runs vanished MAX_ATTEMPTS times: fail them (instead of looping forever) and tell the staff. */
  private async failExhausted() {
    const lease = LEASE_MINUTES();
    const rows = await this.prisma.$queryRaw<{ id: number }[]>(Prisma.sql`
      UPDATE story_requests
      SET failed_stage = CASE WHEN status = 'generating_script' THEN 'script' ELSE 'media' END,
          status = 'failed', failure_reason = 'The automation did not answer after ' || attempts || ' attempts', claimed_at = NULL
      WHERE status IN ('generating_script', 'generating_media') AND claimed_at < now() - make_interval(mins => ${lease}::int) AND attempts >= ${MAX_ATTEMPTS()}::int
      RETURNING id`);
    for (const r of rows) await this.notifyStaff(NotificationType.REQUEST_FAILED, 'A story request failed', `Request #${r.id}`, r.id);
  }

  /** The data of one request for the automation (also readable without claiming, to check a status). */
  async get(id: number, stage?: Stage) {
    const r = await this.prisma.storyRequest.findUnique({ where: { id }, select: payloadSelect });
    if (!r) throw new NotFoundException('Request not found');
    const fields = (r.fields ?? {}) as PersonalizationFields;
    const locale = r.locale as 'ar' | 'en';
    const { age: _age, ...personalization } = fields as PersonalizationFields & { age?: string }; // minimum data: the age is not needed
    return {
      requestId: r.id,
      status: r.status,
      stage: stage ?? (r.status === RequestStatus.GENERATING_MEDIA ? 'media' : 'script'),
      attempt: r.attempts,
      kind: r.kind,
      language: r.locale,
      durationMinutes: r.durationMinutes,
      personalization, // child_name, gender, friend_name, pet_name, pet_type, city, interest, dedication
      template: { id: r.template.id, title: r.template.title, summary: r.template.summary, body: r.template.body },
      suggestedScript: renderScript(r.template.body, personalization, locale), // the template filled with the values: a safe starting point
      values: r.values.map((v) => (locale === 'en' ? v.category.nameEn : v.category.name) ?? v.category.name),
      voice: r.narrator,
      music: r.music,
      artStyle: r.artStyle,
      cover: { color: r.coverColor, nameOnCover: r.nameOnCover },
      approvedScript: stage === 'media' || r.status === RequestStatus.GENERATING_MEDIA ? r.scriptText : null, // for the media stage
      reviewerNote: r.regenNote, // what a reviewer asked to change last time
      regenerations: { script: r.scriptRegens, media: r.mediaRegens },
    };
  }

  // ------------------------------ results ------------------------------

  async saveScript(id: number, text: string) {
    const res = await this.prisma.storyRequest.updateMany({
      where: { id, status: RequestStatus.GENERATING_SCRIPT },
      data: { status: RequestStatus.SCRIPT_REVIEW, scriptText: text, claimedAt: null, regenNote: null, failedStage: null, failureReason: null },
    });
    if (res.count === 0) await this.explain(id, 'generating_script');
    await this.notifyStaff(NotificationType.SCRIPT_READY, 'A script is waiting for review', `Request #${id}`, id);
    return { requestId: id, status: RequestStatus.SCRIPT_REVIEW };
  }

  async saveMedia(id: number, audio: Express.Multer.File, cover: Express.Multer.File, durationSeconds: number) {
    const before = await this.prisma.storyRequest.findUnique({ where: { id }, select: { audioPath: true, coverPath: true } });
    const audioPath = `/uploads/audio/${audio.filename}`;
    const coverPath = `/uploads/covers/${cover.filename}`;
    const res = await this.prisma.storyRequest.updateMany({
      where: { id, status: RequestStatus.GENERATING_MEDIA },
      data: { status: RequestStatus.MEDIA_REVIEW, audioPath, coverPath, audioDuration: durationSeconds, claimedAt: null, regenNote: null, failedStage: null, failureReason: null },
    });
    if (res.count === 0) await this.explain(id, 'generating_media');
    // the replaced (rejected) take is no longer needed
    await Promise.all([deleteStoredFile(before?.audioPath), deleteStoredFile(before?.coverPath)]);
    await this.notifyStaff(NotificationType.AUDIO_SUBMITTED, 'Audio and cover are waiting for review', `Request #${id}`, id);
    return { requestId: id, status: RequestStatus.MEDIA_REVIEW };
  }

  /** The automation could not finish: the request stops with the stage and the reason (a human retries or cancels). */
  async fail(id: number, reason: string) {
    const failed = await this.prisma.$transaction(async (tx) => {
      const base = { status: RequestStatus.FAILED, failureReason: reason, claimedAt: null };
      const script = await tx.storyRequest.updateMany({ where: { id, status: RequestStatus.GENERATING_SCRIPT }, data: { ...base, failedStage: FailedStage.SCRIPT } });
      if (script.count) return FailedStage.SCRIPT;
      const media = await tx.storyRequest.updateMany({ where: { id, status: RequestStatus.GENERATING_MEDIA }, data: { ...base, failedStage: FailedStage.MEDIA } });
      return media.count ? FailedStage.MEDIA : null;
    }, TX_OPTIONS);
    if (!failed) await this.explain(id, 'generating_script or generating_media');
    await this.notifyStaff(NotificationType.REQUEST_FAILED, 'A story request failed', `Request #${id}: ${reason}`.slice(0, 200), id);
    return { requestId: id, status: RequestStatus.FAILED, failedStage: failed };
  }

  // ------------------------------ helpers ------------------------------

  private async explain(id: number, expected: string): Promise<never> {
    const r = await this.prisma.storyRequest.findUnique({ where: { id }, select: { status: true } });
    if (!r) throw new NotFoundException('Request not found');
    throw new ConflictException(`Request #${id} is "${r.status}", expected "${expected}" (cancelled, reassigned after the lease, or already answered)`);
  }

  private async notifyStaff(type: NotificationType, title: string, body: string, requestId: number) {
    const staff = await this.prisma.user.findMany({ where: { role: { in: [...REVIEWER_ROLES] }, isBanned: false, deletedAt: null }, select: { id: true } });
    const created = await this.prisma.$transaction((tx) => this.notifications.createMany(tx, staff.map((s) => ({ userId: s.id, type, title, body, data: { requestId } }))), TX_OPTIONS);
    await this.notifications.dispatch(created);
  }
}
