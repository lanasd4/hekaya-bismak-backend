import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NotificationType } from '../common/enums';
import { Queue } from 'bullmq';
import { buildMeta, Tx } from '../common/types';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsQueryDto } from './dto/notifications-query.dto';

export interface NotifyInput {
  userId: number;
  type: NotificationType;
  title: string;
  body?: string;
  data?: Prisma.InputJsonValue;
  /** also send an email (default false = in-app only) */
  email?: boolean;
}

export interface CreatedNotification {
  id: number;
  sendEmail: boolean;
}

// Mail providers fail sometimes: retry 5 times, waiting 10s, 20s, 40s, 80s (exponential back-off)
const EMAIL_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 10_000 },
  removeOnComplete: true,
  removeOnFail: { age: 7 * 24 * 3600 },
};

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private prisma: PrismaService,
    @InjectQueue('email') private emailQueue: Queue,
  ) {}

  /**
   * Creates in-app notifications INSIDE the caller's transaction, so a notification exists if and only
   * if the business operation committed. Returns ids so the caller can `dispatch` the emails afterwards.
   */
  async createMany(tx: Tx, items: NotifyInput[]): Promise<CreatedNotification[]> {
    if (items.length === 0) return [];
    const rows = await tx.notification.createManyAndReturn({
      data: items.map((i) => ({ userId: i.userId, type: i.type, title: i.title, body: i.body, data: i.data })),
      select: { id: true },
    });
    // The ERD's notifications table has no "send email" column: whether an email goes out is decided here and
    // only those notifications are queued. Ids of one INSERT are assigned in row order, so sorting by id restores it.
    rows.sort((a, b) => a.id - b.id);
    return rows.map((r, i) => ({ id: r.id, sendEmail: items[i].email ?? false }));
  }

  /**
   * Called only AFTER the transaction committed. Emails are queued (IDs only) and sent in the
   * background, so the HTTP response never waits for the mail provider. A queue outage must never
   * fail an already-committed operation.
   */
  async dispatch(created: CreatedNotification[]): Promise<void> {
    const jobs = created
      .filter((n) => n.sendEmail)
      .map((n) => ({
        name: 'notification',
        data: { notificationId: n.id },
        opts: { ...EMAIL_JOB_OPTIONS, jobId: `notification-${n.id}` }, // fixed id: no duplicate jobs
      }));
    if (jobs.length === 0) return;
    try {
      await this.emailQueue.addBulk(jobs);
    } catch (err) {
      this.logger.error(`Failed to enqueue ${jobs.length} email job(s): ${(err as Error).message}`);
    }
  }

  async enqueuePasswordReset(tokenId: string): Promise<void> {
    try {
      await this.emailQueue.add('password-reset', { tokenId }, { ...EMAIL_JOB_OPTIONS, jobId: `pwd-reset-${tokenId}` });
    } catch (err) {
      this.logger.error(`Failed to enqueue password reset email: ${(err as Error).message}`);
    }
  }

  /**
   * Gift card e-mail to the RECIPIENT (not necessarily a registered user). The job carries only the card id; the code
   * is read from the database by the worker. `resend` uses a fresh jobId so a manual re-send is not de-duplicated away.
   */
  async enqueueGiftEmail(giftCardId: number, resend = false): Promise<void> {
    try {
      await this.emailQueue.add('gift-card', { giftCardId }, { ...EMAIL_JOB_OPTIONS, jobId: resend ? `gift-${giftCardId}-${Date.now()}` : `gift-${giftCardId}` });
    } catch (err) {
      this.logger.error(`Failed to enqueue gift email: ${(err as Error).message}`);
    }
  }

  async enqueuePasswordChanged(userId: number): Promise<void> {
    try {
      await this.emailQueue.add('password-changed', { userId }, { ...EMAIL_JOB_OPTIONS, jobId: `pwd-changed-${userId}-${Date.now()}` });
    } catch (err) {
      this.logger.error(`Failed to enqueue password changed email: ${(err as Error).message}`);
    }
  }

  // ------------------------------ in-app inbox ------------------------------

  async list(userId: number, q: NotificationsQueryDto) {
    const where: Prisma.NotificationWhereInput = { userId, ...(q.unread ? { readAt: null } : {}) };
    const [data, total, unreadCount] = await this.prisma.$transaction([
      this.prisma.notification.findMany({
        where,
        select: { id: true, type: true, title: true, body: true, data: true, readAt: true, createdAt: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
      }),
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({ where: { userId, readAt: null } }),
    ]);
    return { data, meta: { ...buildMeta(total, q.page, q.limit), unreadCount } };
  }

  async unreadCount(userId: number) {
    return { unreadCount: await this.prisma.notification.count({ where: { userId, readAt: null } }) };
  }

  async markRead(userId: number, id: number) {
    const res = await this.prisma.notification.updateMany({
      where: { id, userId, readAt: null },
      data: { readAt: new Date() },
    });
    if (res.count === 0) {
      const exists = await this.prisma.notification.findFirst({ where: { id, userId }, select: { id: true } });
      if (!exists) throw new NotFoundException('Notification not found');
    }
    return this.unreadCount(userId);
  }

  async markAllRead(userId: number) {
    await this.prisma.notification.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } });
    return { unreadCount: 0 };
  }
}
