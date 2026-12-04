import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as QRCode from 'qrcode';
import { NotificationType, PrintStatus, StoryStatus } from '../common/enums';
import { buildMeta } from '../common/types';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { PrintQueryDto, UpdatePrintDto } from './dto/print.dto';

// Allowed moves of the printing pipeline (a card never goes backwards)
const NEXT: Record<string, string[]> = {
  [PrintStatus.QUEUED]: [PrintStatus.PRINTED, PrintStatus.CANCELLED],
  [PrintStatus.PRINTED]: [PrintStatus.SHIPPED, PrintStatus.CANCELLED],
  [PrintStatus.SHIPPED]: [PrintStatus.DELIVERED],
};

const cardSelect = {
  id: true,
  quantity: true,
  status: true,
  trackingNo: true,
  scanCount: true,
  lastScannedAt: true,
  revokedAt: true,
  createdAt: true,
  story: { select: { id: true, title: true } },
  address: { select: { id: true, recipientName: true, city: true, country: true } },
} satisfies Prisma.PrintCardSelect;

@Injectable()
export class PrintService {
  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
  ) {}

  private publicBase() {
    return (process.env.PUBLIC_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
  }

  async mine(userId: number, q: PrintQueryDto) {
    const where: Prisma.PrintCardWhereInput = { story: { ownerId: userId }, ...(q.status ? { status: q.status } : {}) };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.printCard.findMany({ where, select: cardSelect, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.limit, take: q.limit }),
      this.prisma.printCard.count({ where }),
    ]);
    return { data, meta: buildMeta(total, q.page, q.limit) };
  }

  /** The QR image the printer (or the parent) uses. The URL carries the secret token. */
  async qrSvg(userId: number, id: number): Promise<string> {
    const card = await this.prisma.printCard.findFirst({ where: { id, story: { ownerId: userId } }, select: { qrToken: true, revokedAt: true } });
    if (!card) throw new NotFoundException('Card not found');
    if (card.revokedAt) throw new ConflictException('This QR code was revoked');
    return QRCode.toString(`${this.publicBase()}/q/${card.qrToken}`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  }

  /** "I lost the card": the old QR stops working at once. Only the owner. */
  async revoke(userId: number, id: number) {
    const res = await this.prisma.printCard.updateMany({ where: { id, story: { ownerId: userId }, revokedAt: null }, data: { revokedAt: new Date() } });
    if (res.count === 0) throw new NotFoundException('Card not found');
    return { message: 'QR code revoked. Order a new card to get a new code.' };
  }

  // ------------------------------ public QR resolution ------------------------------

  /** A scan: counts it and returns what the player needs. Unpaid / revoked / cancelled cards never resolve. */
  async resolve(token: string) {
    const card = await this.prisma.printCard.findUnique({
      where: { qrToken: token },
      select: { id: true, status: true, revokedAt: true, story: { select: { id: true, title: true, durationSeconds: true, coverPath: true, audioPath: true, status: true, linkDisabled: true } } },
    });
    if (!card || card.revokedAt || card.status === PrintStatus.AWAITING_PAYMENT || card.status === PrintStatus.CANCELLED || card.story.linkDisabled || card.story.status !== StoryStatus.PUBLISHED) {
      throw new NotFoundException('This code is not valid');
    }
    return card;
  }

  async scan(token: string) {
    const card = await this.resolve(token);
    await this.prisma.printCard.update({ where: { id: card.id }, data: { scanCount: { increment: 1 }, lastScannedAt: new Date() } });
    return { title: card.story.title, durationSeconds: card.story.durationSeconds, audioUrl: `/q/${token}/audio`, coverUrl: card.story.coverPath ? `/q/${token}/cover` : null };
  }

  // ------------------------------ staff (admin) ------------------------------

  async list(q: PrintQueryDto) {
    const where: Prisma.PrintCardWhereInput = q.status ? { status: q.status } : { status: { not: PrintStatus.AWAITING_PAYMENT } };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.printCard.findMany({
        where,
        select: { ...cardSelect, address: true },
        orderBy: { createdAt: 'asc' },
        skip: (q.page - 1) * q.limit,
        take: q.limit,
      }),
      this.prisma.printCard.count({ where }),
    ]);
    return { data, meta: buildMeta(total, q.page, q.limit) };
  }

  async update(id: number, dto: UpdatePrintDto) {
    if (dto.status === PrintStatus.SHIPPED && !dto.trackingNo) throw new BadRequestException('trackingNo is required when shipping');
    const card = await this.prisma.printCard.findUnique({ where: { id }, select: { status: true, story: { select: { ownerId: true, title: true } } } });
    if (!card) throw new NotFoundException('Card not found');
    if (!NEXT[card.status]?.includes(dto.status)) throw new ConflictException(`A ${card.status} card cannot become ${dto.status}`);

    const created = await this.prisma.$transaction(async (tx) => {
      // conditional update: two admins cannot move the same card twice
      const res = await tx.printCard.updateMany({ where: { id, status: card.status }, data: { status: dto.status, trackingNo: dto.trackingNo ?? undefined } });
      if (res.count === 0) throw new ConflictException('The card was changed by someone else');
      return this.notifications.createMany(tx, [
        { userId: card.story.ownerId, type: NotificationType.PRINT_STATUS, title: `Your printed card is now: ${dto.status}`, body: card.story.title, data: { printCardId: id }, email: dto.status === PrintStatus.SHIPPED },
      ]);
    });
    await this.notifications.dispatch(created);
    return { message: 'Updated' };
  }
}
