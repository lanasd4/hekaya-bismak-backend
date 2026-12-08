import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { LEASE_MINUTES } from '../common/config/automation.config';
import { SessionsService } from '../auth/sessions.service';
import { GiftStatus } from '../common/enums';
import { deleteStoredFile } from '../common/files/upload.util';
import { OrdersService } from '../orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../common/settings/settings.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';

const DAY_MS = 24 * 3600 * 1000;

/**
 * Registers the recurring jobs. They are BullMQ "job schedulers" stored in Redis under a fixed id, so even with
 * 5 server instances a job is created ONCE per tick and executed by ONE worker (a plain in-process cron would run
 * on every instance).
 */
@Injectable()
export class MaintenanceScheduler implements OnModuleInit {
  private readonly logger = new Logger(MaintenanceScheduler.name);

  constructor(@InjectQueue('maintenance') private queue: Queue) {}

  async onModuleInit() {
    const tz = process.env.CRON_TZ || undefined;
    try {
      // every day at 00:10: monthly stories for subscribers, ended subscriptions, expired gift cards
      await this.queue.upsertJobScheduler('nightly', { pattern: '10 0 * * *', tz }, { name: 'nightly' });
      // every day at 03:30: purge deleted children (after 30 days), dead sessions / tokens, stale payments
      await this.queue.upsertJobScheduler('cleanup', { pattern: '30 3 * * *', tz }, { name: 'cleanup' });
      // every 2 minutes: wake the n8n production line when there is work (only when N8N_WEBHOOK_URL is set)
      await this.queue.upsertJobScheduler('pipeline-kick', { every: 2 * 60 * 1000 }, { name: 'pipeline-kick', opts: { removeOnComplete: true, removeOnFail: 20, attempts: 1 } });
      this.logger.log('Scheduled jobs registered: nightly (00:10), cleanup (03:30), pipeline-kick (every 2 min)');
    } catch (e) {
      this.logger.error(`Could not register scheduled jobs (is Redis running?): ${(e as Error).message}`);
    }
  }
}

@Processor('maintenance')
export class MaintenanceProcessor extends WorkerHost {
  private readonly logger = new Logger(MaintenanceProcessor.name);

  constructor(
    private prisma: PrismaService,
    private subscriptions: SubscriptionsService,
    private sessions: SessionsService,
    private orders: OrdersService,
    private settings: SettingsService,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    switch (job.name) {
      case 'nightly': {
        const subs = await this.subscriptions.runMonthly();
        const giftsExpired = await this.expireGifts();
        this.logger.log(`Nightly: ${JSON.stringify({ ...subs, giftsExpired })}`);
        return { ...subs, giftsExpired };
      }
      case 'cleanup': {
        const sessions = await this.sessions.cleanup();
        const purged = await this.purgeDeletedChildren();
        const stalePayments = await this.orders.failStalePayments();
        this.logger.log(`Cleanup: ${JSON.stringify({ sessions, purged, stalePayments })}`);
        return { sessions, purged, stalePayments };
      }
      case 'pipeline-kick':
        return this.kickPipeline();
      default:
        this.logger.warn(`Unknown maintenance job "${job.name}"`);
    }
  }

  /**
   * n8n on a free host sleeps when idle, so it cannot poll. When a request is waiting for a stage (new, or its run vanished
   * and the lease ended) we call the n8n webhook, which wakes it; the workflow then claims the work itself (claim is atomic,
   * so a repeated kick is harmless). Nothing waiting -> no call, and the sleeping n8n stays asleep.
   */
  private async kickPipeline() {
    const base = (process.env.N8N_WEBHOOK_URL ?? '').replace(/\/+$/, '');
    if (!base) return { skipped: 'N8N_WEBHOOK_URL is not set' };
    const lease = LEASE_MINUTES();
    const [row] = await this.prisma.$queryRaw<{ script: number; media: number }[]>(Prisma.sql`
      SELECT
        count(*) FILTER (WHERE status = 'pending' OR (status = 'generating_script' AND claimed_at < now() - make_interval(mins => ${lease}::int)))::int AS script,
        count(*) FILTER (WHERE status = 'generating_media' AND (claimed_at IS NULL OR claimed_at < now() - make_interval(mins => ${lease}::int)))::int AS media
      FROM story_requests`);
    const result: Record<string, unknown> = { script: row?.script ?? 0, media: row?.media ?? 0 };
    for (const stage of ['script', 'media'] as const) {
      const waiting = row?.[stage] ?? 0;
      if (waiting === 0) continue;
      try {
        const res = await fetch(`${base}/hekaya-kick-${stage}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-automation-key': process.env.AUTOMATION_API_KEY ?? '' },
          body: JSON.stringify({ waiting }),
          signal: AbortSignal.timeout(90_000),
        });
        this.logger.log(`Pipeline kick (${stage}): ${waiting} waiting, n8n answered ${res.status}`);
        result[`${stage}Status`] = res.status;
      } catch (e) {
        this.logger.warn(`Pipeline kick (${stage}) failed (n8n asleep or down?): ${(e as Error).message}`); // the next tick tries again
        result[`${stage}Error`] = (e as Error).message;
      }
    }
    return result;
  }

  private async expireGifts(): Promise<number> {
    const res = await this.prisma.giftCard.updateMany({ where: { status: GiftStatus.ACTIVE, expiresAt: { lt: new Date() } }, data: { status: GiftStatus.EXPIRED } });
    return res.count;
  }

  /**
   * Privacy: a child profile deleted by the parent is permanently erased 30 days later (batches of 100).
   * With erase_content the child's stories, scripts and audio / cover files are erased too; otherwise the stories
   * the parent paid for stay in the library, detached from the profile (child_id becomes NULL) and the personal
   * fields snapshot of the requests is wiped.
   */
  private async purgeDeletedChildren(): Promise<number> {
    const { childDataRetentionDays } = await this.settings.get();
    const cutoff = new Date(Date.now() - childDataRetentionDays * DAY_MS);
    const children = await this.prisma.child.findMany({ where: { deletedAt: { lt: cutoff } }, select: { id: true, eraseContent: true }, take: 100 });
    for (const c of children) {
      const files: (string | null)[] = [];
      await this.prisma.$transaction(async (tx) => {
        if (c.eraseContent) {
          const stories = await tx.story.findMany({ where: { childId: c.id }, select: { id: true, audioPath: true, coverPath: true, requestId: true } });
          stories.forEach((s) => files.push(s.audioPath, s.coverPath));
          await tx.story.deleteMany({ where: { childId: c.id } });
          await tx.storyRequest.deleteMany({ where: { childId: c.id } });
        } else {
          await tx.storyRequest.updateMany({ where: { childId: c.id }, data: { fields: {}, scriptText: null } });
        }
        await tx.child.delete({ where: { id: c.id } });
      });
      await Promise.all(files.map((f) => deleteStoredFile(f)));
    }
    return children.length;
  }
}
