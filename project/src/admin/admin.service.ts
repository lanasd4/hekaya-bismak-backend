import { PaginationDto } from '../common/dto/pagination.dto';
import { InjectQueue } from '@nestjs/bullmq';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { Queue } from 'bullmq';
import { AppCache } from '../common/cache/app-cache.service';
import { BCRYPT_ROUNDS } from '../common/config/jwt.config';
import { Role } from '../common/enums';
import { AuthUser, buildMeta, safeUserSelect, TX_OPTIONS } from '../common/types';
import { PrismaService } from '../prisma/prisma.service';
import { AdminUsersQueryDto, CreateStaffDto } from './dto/admin.dto';

@Injectable()
export class AdminService {
  constructor(
    private prisma: PrismaService,
    private cache: AppCache,
    @InjectQueue('maintenance') private maintenance: Queue,
  ) {}

  async listUsers(q: AdminUsersQueryDto) {
    const where: Prisma.UserWhereInput = {
      ...(q.role ? { role: q.role } : {}),
      ...(q.banned !== undefined ? { isBanned: q.banned } : {}),
      ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { email: { contains: q.search, mode: 'insensitive' } }] } : {}),
    };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({ where, select: safeUserSelect, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (q.page - 1) * q.limit, take: q.limit }),
      this.prisma.user.count({ where }),
    ]);
    return { data, meta: buildMeta(total, q.page, q.limit) };
  }

  /** Narrator / editor accounts. A narrator also gets his public narrator profile in the same transaction. */
  async createStaff(dto: CreateStaffDto) {
    const email = dto.email.toLowerCase().trim();
    if (await this.prisma.user.findUnique({ where: { email }, select: { id: true } })) throw new ConflictException('Email is already registered');
    if (dto.role === Role.NARRATOR && !dto.displayName) throw new BadRequestException('displayName is required for a narrator');
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS());
    const user = await this.prisma.$transaction(async (tx) => {
      const u = await tx.user.create({ data: { email, passwordHash, name: dto.name.trim(), role: dto.role }, select: safeUserSelect });
      if (dto.role === Role.NARRATOR) {
        await tx.narrator.create({ data: { userId: u.id, displayName: dto.displayName!.trim(), bio: dto.bio?.trim(), dialect: dto.dialect?.trim() } });
      }
      return u;
    }, TX_OPTIONS);
    await this.cache.invalidate('narrators');
    return user;
  }

  /**
   * Ban takes effect IMMEDIATELY: in the same transaction every session of the user is revoked, and JwtStrategy also
   * checks `isBanned` on every request, so a user who is logged in right now is cut off on the very next request.
   */
  async ban(id: number, admin: AuthUser) {
    if (id === admin.id) throw new ForbiddenException('You cannot ban yourself');
    const user = await this.prisma.user.findUnique({ where: { id }, select: { role: true, isBanned: true } });
    if (!user) throw new NotFoundException('User not found');
    if (user.role === Role.ADMIN) throw new ForbiddenException('Admin accounts cannot be banned');
    if (user.isBanned) throw new ConflictException('User is already banned');
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { isBanned: true } });
      await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      if (user.role === Role.NARRATOR) await tx.narrator.updateMany({ where: { userId: id }, data: { isActive: false } }); // no new jobs
    }, TX_OPTIONS);
    await this.cache.invalidate('narrators');
    return this.prisma.user.findUnique({ where: { id }, select: safeUserSelect });
  }

  async unban(id: number) {
    const res = await this.prisma.user.updateMany({ where: { id, isBanned: true }, data: { isBanned: false } });
    if (res.count === 0) {
      const exists = await this.prisma.user.findUnique({ where: { id }, select: { id: true } });
      if (!exists) throw new NotFoundException('User not found');
      throw new ConflictException('User is not banned');
    }
    return this.prisma.user.findUnique({ where: { id }, select: safeUserSelect });
  }

  /** Runs the nightly job now (demo / tests). It goes through the same queue as the scheduled one. */
  async runNightlyNow() {
    await this.maintenance.add('nightly', {}, { removeOnComplete: true, removeOnFail: true });
    return { message: 'Nightly job queued' };
  }

  // ------------------------------ dashboard tables (no gift codes, no child data) ------------------------------

  private async page<T>(q: PaginationDto, rows: Promise<T[]>, total: Promise<number>) {
    const [data, count] = await Promise.all([rows, total]);
    return { data, meta: buildMeta(count, q.page, q.limit) };
  }

  listOrders(q: PaginationDto) {
    const args = { skip: (q.page - 1) * q.limit, take: q.limit, orderBy: { createdAt: 'desc' as const } };
    return this.page(q, this.prisma.order.findMany({ ...args, select: { id: true, status: true, total: true, currency: true, createdAt: true, paidAt: true, user: { select: { id: true, name: true, role: true } } } }), this.prisma.order.count());
  }

  listSubscriptions(q: PaginationDto) {
    const args = { skip: (q.page - 1) * q.limit, take: q.limit, orderBy: { id: 'desc' as const } };
    return this.page(q, this.prisma.subscription.findMany({ ...args, select: { id: true, status: true, currentPeriodEnd: true, plan: { select: { code: true, name: true } }, user: { select: { id: true, name: true } } } }), this.prisma.subscription.count());
  }

  listGifts(q: PaginationDto) {
    const args = { skip: (q.page - 1) * q.limit, take: q.limit, orderBy: { id: 'desc' as const } };
    return this.page(q, this.prisma.giftCard.findMany({ ...args, select: { id: true, status: true, expiresAt: true, plan: { select: { code: true, name: true } }, purchaser: { select: { id: true, name: true } } } }), this.prisma.giftCard.count());
  }
}
