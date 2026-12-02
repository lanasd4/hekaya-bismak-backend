import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { randomUUID } from 'crypto';
import { deleteStoredFile, verifyUploads } from '../common/files/upload.util';
import { safeUserSelect, TX_OPTIONS } from '../common/types';
import { PrismaService } from '../prisma/prisma.service';

/** Profile picture, "download my data" and "delete my account". */
@Injectable()
export class AccountService {
  constructor(private prisma: PrismaService) {}

  async setAvatar(userId: number, file: Express.Multer.File) {
    await verifyUploads([file]);
    const old = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { avatarPath: true } });
    await this.prisma.user.update({ where: { id: userId }, data: { avatarPath: `/uploads/avatars/${file.filename}` } });
    await deleteStoredFile(old.avatarPath);
    return { avatarUrl: '/users/me/avatar' };
  }

  async avatarPath(userId: number): Promise<string> {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { avatarPath: true } });
    if (!u.avatarPath) throw new NotFoundException('No picture yet');
    return u.avatarPath;
  }

  async export(userId: number) {
    const [account, children, requests, orders, addresses] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: safeUserSelect }),
      this.prisma.child.findMany({ where: { ownerId: userId, deletedAt: null }, include: { interests: { select: { interest: { select: { name: true } } } } } }),
      this.prisma.storyRequest.findMany({ where: { ownerId: userId }, select: { id: true, status: true, fields: true, dedication: true, createdAt: true, story: { select: { id: true, title: true, publishedAt: true } } } }),
      this.prisma.order.findMany({ where: { userId }, select: { id: true, status: true, total: true, currency: true, createdAt: true } }),
      this.prisma.shippingAddress.findMany({ where: { userId } }),
    ]);
    return { exportedAt: new Date(), account, children, requests, orders, addresses };
  }

  /** Anonymises the account in one transaction; the nightly cleanup erases the children's content 30 days later. */
  async erase(userId: number, password: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true, avatarPath: true } });
    if (!(await bcrypt.compare(password, user.passwordHash))) throw new ForbiddenException('Wrong password');
    const now = new Date();
    const unusable = await bcrypt.hash(randomUUID(), 10);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { name: 'Deleted user', email: `deleted-${userId}@deleted.invalid`, passwordHash: unusable, phone: null, avatarPath: null, isBanned: true, deletedAt: now },
      });
      await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
      await tx.child.updateMany({ where: { ownerId: userId }, data: { deletedAt: now, eraseContent: true } });
      await tx.subscription.updateMany({ where: { userId, status: { in: ['active', 'paused'] } }, data: { status: 'cancelled', cancelAtPeriodEnd: true } });
      // every public way into the family's stories is closed
      await tx.story.updateMany({ where: { ownerId: userId }, data: { linkCode: null, status: 'pending_review' } });
      await tx.storyShare.updateMany({ where: { createdById: userId, revokedAt: null }, data: { revokedAt: now } });
      await tx.classroom.updateMany({ where: { organization: { ownerId: userId } }, data: { linkCode: null } });
      await tx.organization.updateMany({ where: { ownerId: userId }, data: { status: 'suspended' } });
    }, TX_OPTIONS);
    await deleteStoredFile(user.avatarPath);
    return { message: 'Account deleted' };
  }
}
