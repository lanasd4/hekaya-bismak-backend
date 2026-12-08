import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AppCache } from '../common/cache/app-cache.service';
import { PlanKind } from '../common/enums';
import { deleteStoredFile } from '../common/files/upload.util';
import { money } from '../common/money';
import { buildMeta } from '../common/types';
import { detectRequiredFields } from '../common/utils/template.util';
import { PrismaService } from '../prisma/prisma.service';
import { CreateArtStyleDto, CreateSampleDto, UpdateArtStyleDto, UpdateSampleDto, CreateCategoryDto, CreateInterestDto, CreateMusicDto, CreatePlanDto, CreateTemplateDto, TemplatesQueryDto, UpdateCategoryDto, UpdatePlanDto, UpdateTemplateDto, UpdateNarratorDto } from './dto/catalog.dto';

const isUniqueError = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

const templateCard = {
  id: true,
  title: true,
  summary: true,
  locale: true,
  ageMin: true,
  ageMax: true,
  durationMin: true,
  requiredFields: true,
  imageUrl: true,
  category: { select: { id: true, name: true, nameEn: true, kind: true } },
} satisfies Prisma.StoryTemplateSelect;

/**
 * Catalogue data (categories, interests, narrators, music, plans, templates) is read on every "make my story"
 * page and changes rarely: cached, and every admin write bumps the cache version so the change is visible at once.
 */
@Injectable()
export class CatalogService {
  constructor(
    private prisma: PrismaService,
    private cache: AppCache,
  ) {}

  // ------------------------------ public reads ------------------------------

  listCategories() {
    return this.cache.wrap('categories', 'all', () => this.prisma.storyCategory.findMany({ orderBy: [{ kind: 'asc' }, { name: 'asc' }] }), 3600);
  }

  listInterests() {
    return this.cache.wrap('interests', 'all', () => this.prisma.interest.findMany({ orderBy: { name: 'asc' } }), 3600);
  }

  listNarrators() {
    return this.cache.wrap(
      'narrators',
      'active',
      () =>
        this.prisma.narrator.findMany({
          where: { isActive: true },
          select: { id: true, displayName: true, bio: true, dialect: true, samplePath: true, ratingSum: true, ratingCount: true, completedCount: true },
          orderBy: { displayName: 'asc' },
        }),
      600,
    );
  }

  listMusic() {
    return this.cache.wrap('music', 'active', () => this.prisma.musicTrack.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } }), 3600);
  }

  listPlans() {
    return this.cache.wrap('plans', 'active', () => this.prisma.pricingPlan.findMany({ where: { isActive: true }, orderBy: [{ kind: 'asc' }, { price: 'asc' }] }), 600);
  }

  listTemplates(q: TemplatesQueryDto) {
    const key = JSON.stringify([q.page, q.limit, q.search ?? '', q.categoryId ?? 0, q.age ?? -1, q.locale ?? '']);
    return this.cache.wrap(
      'templates',
      key,
      async () => {
        const where: Prisma.StoryTemplateWhereInput = {
          isPublished: true,
          ...(q.categoryId ? { categoryId: q.categoryId } : {}),
          ...(q.locale ? { locale: q.locale } : {}),
          ...(q.age !== undefined ? { ageMin: { lte: q.age }, ageMax: { gte: q.age } } : {}),
          ...(q.search ? { title: { contains: q.search, mode: 'insensitive' } } : {}),
        };
        const [data, total] = await this.prisma.$transaction([
          this.prisma.storyTemplate.findMany({ where, select: templateCard, orderBy: { id: 'desc' }, skip: (q.page - 1) * q.limit, take: q.limit }),
          this.prisma.storyTemplate.count({ where }),
        ]);
        return { data, meta: buildMeta(total, q.page, q.limit) };
      },
      60,
    );
  }

  listArtStyles() {
    return this.cache.wrap('artStyles', 'active', () => this.prisma.artStyle.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] }), 3600);
  }

  /** Landing page: demo stories anybody can listen to (public files). */
  listSamples() {
    return this.cache.wrap('samples', 'active', () => this.prisma.sampleStory.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] }), 600);
  }

  async getTemplate(id: number) {
    const t = await this.prisma.storyTemplate.findFirst({ where: { id, isPublished: true }, select: { ...templateCard, body: false } });
    if (!t) throw new NotFoundException('Template not found');
    return t;
  }

  // ------------------------------ admin / editor writes ------------------------------

  async createArtStyle(dto: CreateArtStyleDto) {
    try {
      const a = await this.prisma.artStyle.create({ data: { ...dto, code: dto.code.trim().toLowerCase() } });
      await this.cache.invalidate('artStyles');
      return a;
    } catch (e) {
      if (isUniqueError(e)) throw new ConflictException('An art style with this code already exists');
      throw e;
    }
  }

  async updateArtStyle(id: number, dto: UpdateArtStyleDto) {
    try {
      const a = await this.prisma.artStyle.update({ where: { id }, data: dto });
      await this.cache.invalidate('artStyles');
      return a;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') throw new NotFoundException('Art style not found');
      throw e;
    }
  }

  async createSample(dto: CreateSampleDto, files: { audio?: Express.Multer.File[]; cover?: Express.Multer.File[] }) {
    const audio = files.audio?.[0];
    if (!audio) throw new BadRequestException('Audio file is required (field "audio")');
    const sample = await this.prisma.sampleStory.create({
      data: {
        title: dto.title.trim(), description: dto.description?.trim(), durationSeconds: dto.durationSeconds, sortOrder: dto.sortOrder ?? 0,
        audioUrl: `/uploads/showcase/${audio.filename}`, coverUrl: files.cover?.[0] ? `/uploads/showcase/${files.cover[0].filename}` : null,
      },
    });
    await this.cache.invalidate('samples');
    return sample;
  }

  async updateSample(id: number, dto: UpdateSampleDto) {
    try {
      const s = await this.prisma.sampleStory.update({ where: { id }, data: dto });
      await this.cache.invalidate('samples');
      return s;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') throw new NotFoundException('Sample not found');
      throw e;
    }
  }

  async deleteSample(id: number) {
    const s = await this.prisma.sampleStory.findUnique({ where: { id } });
    if (!s) throw new NotFoundException('Sample not found');
    await this.prisma.sampleStory.delete({ where: { id } });
    await Promise.all([deleteStoredFile(s.audioUrl), deleteStoredFile(s.coverUrl)]);
    await this.cache.invalidate('samples');
    return { message: 'Sample deleted' };
  }

  async createCategory(dto: CreateCategoryDto) {
    try {
      const c = await this.prisma.storyCategory.create({ data: { name: dto.name.trim(), nameEn: dto.nameEn?.trim(), kind: dto.kind ?? 'theme', imageUrl: dto.imageUrl } });
      await this.cache.invalidate('categories', 'templates');
      return c;
    } catch (e) {
      if (isUniqueError(e)) throw new ConflictException('A category with this name already exists');
      throw e;
    }
  }

  async updateCategory(id: number, dto: UpdateCategoryDto) {
    try {
      const c = await this.prisma.storyCategory.update({ where: { id }, data: { name: dto.name?.trim(), nameEn: dto.nameEn?.trim(), imageUrl: dto.imageUrl } });
      await this.cache.invalidate('categories', 'templates');
      return c;
    } catch (e) {
      if (isUniqueError(e)) throw new ConflictException('A category with this name already exists');
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') throw new NotFoundException('Category not found');
      throw e;
    }
  }

  async createInterest(dto: CreateInterestDto) {
    try {
      const i = await this.prisma.interest.create({ data: { name: dto.name.trim(), nameEn: dto.nameEn?.trim() } });
      await this.cache.invalidate('interests');
      return i;
    } catch (e) {
      if (isUniqueError(e)) throw new ConflictException('This interest already exists');
      throw e;
    }
  }

  async createMusic(dto: CreateMusicDto, file: Express.Multer.File) {
    const track = await this.prisma.musicTrack.create({ data: { name: dto.name.trim(), mood: dto.mood.trim(), filePath: `/uploads/music/${file.filename}` } });
    await this.cache.invalidate('music');
    return track;
  }

  async createTemplate(userId: number, dto: CreateTemplateDto) {
    const ageMin = dto.ageMin ?? 3;
    const ageMax = dto.ageMax ?? 10;
    if (ageMax < ageMin) throw new BadRequestException('ageMax must be >= ageMin');
    await this.requireCategory(dto.categoryId);
    const t = await this.prisma.storyTemplate.create({
      data: {
        categoryId: dto.categoryId,
        title: dto.title.trim(),
        summary: dto.summary.trim(),
        body: dto.body,
        locale: dto.locale ?? 'ar',
        ageMin,
        ageMax,
        durationMin: dto.durationMin ?? 5,
        imageUrl: dto.imageUrl,
        requiredFields: detectRequiredFields(dto.body), // the form asks only for what the script really uses
        isPublished: dto.isPublished ?? false,
      },
    });
    await this.cache.invalidate('templates');
    return t;
  }

  async updateTemplate(id: number, dto: UpdateTemplateDto) {
    const current = await this.prisma.storyTemplate.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Template not found');
    if (dto.categoryId) await this.requireCategory(dto.categoryId);
    const ageMin = dto.ageMin ?? current.ageMin;
    const ageMax = dto.ageMax ?? current.ageMax;
    if (ageMax < ageMin) throw new BadRequestException('ageMax must be >= ageMin');
    const t = await this.prisma.storyTemplate.update({
      where: { id },
      data: {
        categoryId: dto.categoryId,
        title: dto.title?.trim(),
        summary: dto.summary?.trim(),
        body: dto.body,
        ageMin,
        ageMax,
        durationMin: dto.durationMin,
        imageUrl: dto.imageUrl,
        isPublished: dto.isPublished,
        ...(dto.body ? { requiredFields: detectRequiredFields(dto.body) } : {}),
      },
    });
    await this.cache.invalidate('templates');
    return t;
  }

  /** Staff view of one template INCLUDING the script body (never exposed publicly). */
  async getTemplateForStaff(id: number) {
    const t = await this.prisma.storyTemplate.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('Template not found');
    return t;
  }

  async createPlan(dto: CreatePlanDto) {
    if (dto.kind === PlanKind.SUBSCRIPTION && !dto.periodDays) throw new BadRequestException('A subscription plan needs periodDays');
    try {
      const p = await this.prisma.pricingPlan.create({
        data: {
          code: dto.code.trim().toLowerCase(),
          kind: dto.kind,
          name: dto.name.trim(),
          description: dto.description?.trim(),
          price: money(dto.price),
          storiesIncluded: dto.storiesIncluded ?? 1,
          periodDays: dto.periodDays,
          isFamily: dto.kind === PlanKind.SUBSCRIPTION && !!dto.isFamily,
          giftDiscountPercent: dto.giftDiscountPercent ?? 0,
        },
      });
      await this.cache.invalidate('plans');
      return p;
    } catch (e) {
      if (isUniqueError(e)) throw new ConflictException('A plan with this code already exists');
      throw e;
    }
  }

  async updatePlan(id: number, dto: UpdatePlanDto) {
    try {
      // Changing a price never touches old orders: order_items keep a snapshot of the unit price
      const p = await this.prisma.pricingPlan.update({
        where: { id },
        data: { name: dto.name?.trim(), description: dto.description?.trim(), price: dto.price !== undefined ? money(dto.price) : undefined, isActive: dto.isActive, giftDiscountPercent: dto.giftDiscountPercent },
      });
      await this.cache.invalidate('plans');
      return p;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') throw new NotFoundException('Plan not found');
      throw e;
    }
  }

  async updateNarrator(id: number, dto: UpdateNarratorDto) {
    try {
      const n = await this.prisma.narrator.update({
        where: { id },
        data: { displayName: dto.displayName?.trim(), bio: dto.bio?.trim(), dialect: dto.dialect?.trim(), voiceId: dto.voiceId?.trim(), isActive: dto.isActive },
        select: { id: true, displayName: true, bio: true, dialect: true, voiceId: true, isActive: true },
      });
      await this.cache.invalidate('narrators');
      return n;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') throw new NotFoundException('Narrator not found');
      throw e;
    }
  }

  async setNarratorSample(narratorId: number, file: Express.Multer.File) {
    const n = await this.prisma.narrator.findUnique({ where: { id: narratorId }, select: { samplePath: true } });
    if (!n) throw new NotFoundException('Narrator not found');
    await this.prisma.narrator.update({ where: { id: narratorId }, data: { samplePath: `/uploads/samples/${file.filename}` } });
    await deleteStoredFile(n.samplePath);
    await this.cache.invalidate('narrators');
    return { samplePath: `/uploads/samples/${file.filename}` };
  }

  private async requireCategory(id: number) {
    const c = await this.prisma.storyCategory.findUnique({ where: { id }, select: { id: true } });
    if (!c) throw new BadRequestException('Unknown category');
  }
}
