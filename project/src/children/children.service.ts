import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CONSENT_VERSION, CreateChildDto, UpdateChildDto } from './dto/child.dto';

const childSelect = {
  id: true,
  name: true,
  birthYear: true,
  gender: true,
  city: true,
  bestFriendName: true,
  petName: true,
  petType: true,
  consentAt: true,
  createdAt: true,
  interests: { select: { interest: { select: { id: true, name: true, nameEn: true } } } },
} as const;

const flatten = <T extends { interests: { interest: unknown }[] }>(c: T) => ({ ...c, interests: c.interests.map((i) => i.interest) });

@Injectable()
export class ChildrenService {
  constructor(private prisma: PrismaService) {}

  async create(ownerId: number, dto: CreateChildDto) {
    if (dto.parentalConsent !== true) throw new BadRequestException('Parental consent is required to create a child profile');
    const interestIds = await this.validInterests(dto.interestIds);
    const child = await this.prisma.child.create({
      data: {
        ownerId,
        name: dto.name.trim(),
        birthYear: dto.birthYear,
        gender: dto.gender,
        city: dto.city?.trim(),
        bestFriendName: dto.bestFriendName?.trim(),
        petName: dto.petName?.trim(),
        petType: dto.petType?.trim(),
        consentAt: new Date(),
        consentVersion: CONSENT_VERSION,
        interests: { create: interestIds.map((interestId) => ({ interestId })) },
      },
      select: childSelect,
    });
    return flatten(child);
  }

  async list(ownerId: number) {
    const rows = await this.prisma.child.findMany({
      where: { ownerId, deletedAt: null },
      select: childSelect,
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(flatten);
  }

  async get(ownerId: number, id: number) {
    // ownerId is part of the WHERE: somebody else's child is simply "not found"
    const child = await this.prisma.child.findFirst({ where: { id, ownerId, deletedAt: null }, select: childSelect });
    if (!child) throw new NotFoundException('Child profile not found');
    return flatten(child);
  }

  async update(ownerId: number, id: number, dto: UpdateChildDto) {
    await this.get(ownerId, id);
    const interestIds = dto.interestIds ? await this.validInterests(dto.interestIds) : null;
    await this.prisma.$transaction(async (tx) => {
      await tx.child.update({
        where: { id },
        data: {
          name: dto.name?.trim(),
          gender: dto.gender,
          city: dto.city?.trim(),
          bestFriendName: dto.bestFriendName?.trim(),
          petName: dto.petName?.trim(),
          petType: dto.petType?.trim(),
        },
      });
      if (interestIds) {
        await tx.childInterest.deleteMany({ where: { childId: id } });
        await tx.childInterest.createMany({ data: interestIds.map((interestId) => ({ childId: id, interestId })) });
      }
    });
    return this.get(ownerId, id);
  }

  /**
   * Soft delete: the profile disappears at once (and a live subscription is cancelled), the row is purged by the
   * nightly job after 30 days. With eraseContent the child's stories + audio files are erased at purge time too.
   */
  async remove(ownerId: number, id: number, eraseContent = false) {
    await this.get(ownerId, id);
    await this.prisma.$transaction([
      this.prisma.child.update({ where: { id }, data: { deletedAt: new Date(), eraseContent } }),
      this.prisma.subscription.updateMany({
        where: { childId: id, status: { in: ['active', 'paused'] } },
        data: { status: 'cancelled', cancelAtPeriodEnd: true },
      }),
    ]);
    return { message: 'Child profile deleted. Its data will be permanently erased within 30 days.' };
  }

  /** Used by other modules: the child must belong to the user and not be deleted. */
  async requireOwned(ownerId: number, childId: number) {
    const child = await this.prisma.child.findFirst({ where: { id: childId, ownerId, deletedAt: null } });
    if (!child) throw new NotFoundException('Child profile not found');
    return child;
  }

  private async validInterests(ids?: number[]): Promise<number[]> {
    const unique = [...new Set(ids ?? [])];
    if (unique.length === 0) return [];
    const found = await this.prisma.interest.count({ where: { id: { in: unique } } });
    if (found !== unique.length) throw new BadRequestException('Unknown interest id');
    return unique;
  }
}
