import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CreditsService } from '../credits/credits.service';
import { NotificationType, OrgStatus, RequestKind, RequestStatus, Role } from '../common/enums';
import { AuthUser, buildMeta, Tx, TX_OPTIONS } from '../common/types';
import { cleanText, PersonalizationFields, renderScript } from '../common/utils/template.util';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../common/settings/settings.service';
import { AdminCreateRequestDto, CreateRequestDto, CreateSampleDto, RequestsQueryDto } from './dto/request.dto';

const currentYear = () => new Date().getUTCFullYear();

const requestSelect = {
  id: true,
  status: true,
  kind: true,
  failedStage: true,
  durationMinutes: true,
  locale: true,
  dedication: true,
  submittedAt: true,
  createdAt: true,
  child: { select: { id: true, name: true } },
  classroom: { select: { id: true, name: true } },
  template: { select: { id: true, title: true } },
  narrator: { select: { id: true, displayName: true } },
  music: { select: { id: true, name: true } },
  story: { select: { id: true, status: true } },
  artStyle: { select: { id: true, code: true, name: true } },
  coverColor: true,
  nameOnCover: true,
  values: { select: { category: { select: { id: true, name: true, nameEn: true } } } },
} satisfies Prisma.StoryRequestSelect;

// values come back as [{ category }] from Prisma: flatten to [{ id, name, nameEn }]
const flat = <T extends { values: { category: unknown }[] }>(r: T) => ({ ...r, values: r.values.map((v) => v.category) });

@Injectable()
export class RequestsService {
  constructor(
    private prisma: PrismaService,
    private credits: CreditsService,
    private notifications: NotificationsService,
    private settings: SettingsService,
  ) {}

  create(user: AuthUser, dto: CreateRequestDto) {
    return this.build(user, dto, false);
  }

  /**
   * Dashboard: an admin makes a story on behalf of a user (the story lands in that user's library).
   * It spends no credit unless `spendCredit` is true.
   */
  async createFor(dto: AdminCreateRequestDto) {
    const owner = await this.prisma.user.findFirst({ where: { id: dto.userId, deletedAt: null, isBanned: false, role: { in: [Role.PARENT, Role.SCHOOL_ADMIN] } }, select: { id: true, email: true, role: true } });
    if (!owner) throw new NotFoundException('User not found (or not a parent / school account)');
    const asOwner: AuthUser = { id: owner.id, email: owner.email, role: owner.role as Role, sessionId: 'admin' };
    return this.build(asOwner, dto, false, { kind: RequestKind.ADMIN_FOR_USER, skipCredit: !dto.spendCredit });
  }

  /**
   * Dashboard: a general story for the home page. No child, no credit: it goes through the same production line and,
   * when a reviewer approves the media, becomes an active sample story instead of landing in a library.
   */
  async createSample(admin: AuthUser, dto: CreateSampleDto) {
    const [template, narrator, music, style] = await Promise.all([
      this.prisma.storyTemplate.findFirst({ where: { id: dto.templateId, isPublished: true } }),
      this.prisma.narrator.findFirst({ where: { id: dto.narratorId, isActive: true } }),
      dto.musicId ? this.prisma.musicTrack.findFirst({ where: { id: dto.musicId, isActive: true } }) : Promise.resolve(null),
      dto.artStyleId ? this.prisma.artStyle.findFirst({ where: { id: dto.artStyleId, isActive: true } }) : Promise.resolve(null),
    ]);
    if (!template) throw new NotFoundException('Story template not found');
    if (!narrator) throw new NotFoundException('Narrator (voice) not found');
    if (dto.musicId && !music) throw new NotFoundException('Music track not found');
    if (dto.artStyleId && !style) throw new NotFoundException('Art style not found');
    const valueIds = [...new Set(dto.valueIds ?? [])];
    if (valueIds.length && (await this.prisma.storyCategory.count({ where: { id: { in: valueIds }, kind: 'value' } })) !== valueIds.length) {
      throw new BadRequestException('valueIds must be categories of kind "value"');
    }
    const fields: PersonalizationFields = {
      child_name: cleanText(dto.heroName),
      gender: dto.gender ?? null,
      friend_name: dto.friendName ? cleanText(dto.friendName) : undefined,
      pet_name: dto.petName ? cleanText(dto.petName) : undefined,
      pet_type: dto.petType ? cleanText(dto.petType) : undefined,
      city: dto.city ? cleanText(dto.city) : undefined,
      interest: dto.interest ? cleanText(dto.interest) : undefined,
      dedication: dto.dedication ? cleanText(dto.dedication, 300) : undefined,
    };
    const created = await this.prisma.storyRequest.create({
      data: {
        ownerId: admin.id, templateId: template.id, narratorId: narrator.id, musicId: music?.id ?? null,
        durationMinutes: dto.durationMinutes ?? template.durationMin, fields: fields as Prisma.InputJsonValue, dedication: fields.dedication ?? null,
        locale: template.locale, artStyleId: dto.artStyleId, coverColor: dto.coverColor, nameOnCover: dto.nameOnCover ?? true,
        kind: RequestKind.SAMPLE, status: RequestStatus.PENDING, submittedAt: new Date(),
        values: { create: valueIds.map((categoryId) => ({ categoryId })) },
      },
      select: { id: true, status: true, kind: true },
    });
    return created;
  }

  /** "Quick preview" before generating: same validation as create, but nothing is saved and no credit is spent. */
  preview(user: AuthUser, dto: CreateRequestDto) {
    return this.build(user, dto, true);
  }

  private async build(user: AuthUser, dto: CreateRequestDto, previewOnly: boolean, opts: { kind?: RequestKind; skipCredit?: boolean } = {}) {
    if (!!dto.childId === !!dto.classroomId) throw new BadRequestException('Send exactly one of childId or classroomId');

    const [template, narrator, music] = await Promise.all([
      this.prisma.storyTemplate.findFirst({ where: { id: dto.templateId, isPublished: true } }),
      this.prisma.narrator.findFirst({ where: { id: dto.narratorId, isActive: true } }),
      dto.musicId ? this.prisma.musicTrack.findFirst({ where: { id: dto.musicId, isActive: true } }) : Promise.resolve(null),
    ]);
    if (!template) throw new NotFoundException('Story template not found');
    if (!narrator) throw new NotFoundException('Narrator not found');
    if (dto.musicId && !music) throw new NotFoundException('Music track not found');

    // ---- who is the story for? (ownership is checked in the query itself) ----
    let fields: PersonalizationFields = {};
    let childId: number | null = null;
    let classroomId: number | null = null;
    if (dto.childId) {
      if (user.role !== Role.PARENT) throw new ForbiddenException('Only parents create stories for a child');
      const child = await this.prisma.child.findFirst({
        where: { id: dto.childId, ownerId: user.id, deletedAt: null },
        include: { interests: { select: { interest: { select: { name: true, nameEn: true } } } } },
      });
      if (!child) throw new NotFoundException('Child profile not found');
      const age = currentYear() - child.birthYear;
      if (age < template.ageMin || age > template.ageMax) {
        throw new BadRequestException(`This story is for ages ${template.ageMin}-${template.ageMax} (the child is about ${age})`);
      }
      const firstInterest = child.interests[0]?.interest;
      fields = {
        child_name: child.name,
        gender: child.gender as 'boy' | 'girl' | null,
        age: String(age),
        city: child.city ?? undefined,
        friend_name: child.bestFriendName ?? undefined,
        pet_name: child.petName ?? undefined,
        pet_type: child.petType ?? undefined,
        interest: (template.locale === 'en' ? firstInterest?.nameEn : firstInterest?.name) ?? undefined,
      };
      childId = child.id;
    } else {
      if (user.role !== Role.SCHOOL_ADMIN) throw new ForbiddenException('Only school accounts create stories for a classroom');
      const classroom = await this.prisma.classroom.findFirst({
        where: { id: dto.classroomId, organization: { ownerId: user.id, status: OrgStatus.ACTIVE } },
        select: { id: true, name: true },
      });
      if (!classroom) throw new NotFoundException('Classroom not found (or the school is not approved yet)');
      fields = { child_name: classroom.name }; // the script addresses the whole class
      classroomId = classroom.id;
    }

    // Values typed in the form override the profile
    const overrides: PersonalizationFields = {
      friend_name: dto.friendName,
      pet_name: dto.petName,
      pet_type: dto.petType,
      city: dto.city,
      interest: dto.interest,
    };
    for (const [k, v] of Object.entries(overrides)) if (v) (fields as Record<string, unknown>)[k] = cleanText(v);
    if (dto.dedication) fields.dedication = cleanText(dto.dedication, 300);
    const custom = [...new Set([...(dto.customValues ?? []), dto.customValue ?? ''].map((v) => cleanText(v)).filter(Boolean))].slice(0, 3);
    if (custom.length) fields.custom_value = custom.join('، ');

    // ---- step 2 / 4 choices ----
    const valueIds = [...new Set(dto.valueIds ?? [])];
    if (valueIds.length) {
      const ok = await this.prisma.storyCategory.count({ where: { id: { in: valueIds }, kind: 'value' } });
      if (ok !== valueIds.length) throw new BadRequestException('valueIds must be categories of kind "value"');
    }
    if (dto.artStyleId) {
      const style = await this.prisma.artStyle.findFirst({ where: { id: dto.artStyleId, isActive: true }, select: { id: true } });
      if (!style) throw new NotFoundException('Art style not found');
    }

    if (previewOnly) {
      const locale = template.locale as 'ar' | 'en';
      const credits = await this.credits.balance(user.id);
      return {
        title: renderScript(template.title, fields, locale),
        summary: renderScript(template.summary ?? '', fields, locale),
        narrator: { id: narrator.id, displayName: narrator.displayName, samplePath: narrator.samplePath },
        music: music ? { id: music.id, name: music.name } : null,
        durationMinutes: dto.durationMinutes ?? template.durationMin,
        dedication: fields.dedication ?? null,
        coverColor: dto.coverColor ?? null,
        nameOnCover: dto.nameOnCover ?? true,
        creditsRemaining: credits.remaining,
      };
    }

    const request = await this.prisma.storyRequest.create({
      data: {
        ownerId: user.id,
        childId,
        classroomId,
        templateId: template.id,
        narratorId: narrator.id,
        musicId: music?.id ?? null,
        durationMinutes: dto.durationMinutes ?? template.durationMin,
        fields: fields as Prisma.InputJsonValue,
        dedication: fields.dedication ?? null,
        locale: template.locale,
        kind: opts.kind ?? RequestKind.CUSTOMER,
        artStyleId: dto.artStyleId,
        coverColor: dto.coverColor,
        nameOnCover: dto.nameOnCover ?? true,
        values: { create: valueIds.map((categoryId) => ({ categoryId })) },
      },
      select: { id: true },
    });

    if (dto.submit === false) return this.get(user, request.id);
    return this.submit(user, request.id, { skipCredit: opts.skipCredit });
  }

  /**
   * draft -> pending. In ONE transaction: the status flips (conditional update, so a double click submits once), one
   * credit is spent (402 if none, everything rolls back; skipped for admin-made stories) and the staff are notified.
   * The automation (n8n) then claims the request and writes the script.
   */
  async submit(user: AuthUser, id: number, opts: { skipCredit?: boolean } = {}) {
    // reviewers always; admins too while "admin alerts" is on
    const { adminAlerts } = await this.settings.get();
    const staff = await this.prisma.user.findMany({ where: { role: { in: adminAlerts ? [Role.EDITOR, Role.ADMIN] : [Role.EDITOR] }, isBanned: false }, select: { id: true } });
    const created = await this.prisma.$transaction(async (tx) => {
      const req = await tx.storyRequest.findFirst({ where: { id, ownerId: user.id }, include: { template: { select: { title: true } } } });
      if (!req) throw new NotFoundException('Request not found');

      const flipped = await tx.storyRequest.updateMany({
        where: { id, ownerId: user.id, status: RequestStatus.DRAFT },
        data: { status: RequestStatus.PENDING, submittedAt: new Date() },
      });
      if (flipped.count === 0) throw new ConflictException('This request was already submitted');

      if (!opts.skipCredit) {
        const creditId = await this.credits.consume(tx, user.id);
        await tx.storyRequest.update({ where: { id }, data: { creditId } });
      }

      return this.notifications.createMany(
        tx,
        staff.map((e) => ({ userId: e.id, type: NotificationType.REQUEST_SUBMITTED, title: 'New story request', body: req.template.title, data: { requestId: id } })),
      );
    }, TX_OPTIONS);
    await this.notifications.dispatch(created);
    return this.get(user, id);
  }

  /** Allowed while nothing is being generated (draft, pending, script review, failed). The credit goes back to the parent. */
  async cancel(user: AuthUser, id: number) {
    await this.prisma.$transaction(async (tx) => {
      const req = await tx.storyRequest.findFirst({ where: { id, ownerId: user.id }, select: { creditId: true, delivery: { select: { id: true } } } });
      if (!req) throw new NotFoundException('Request not found');
      const res = await tx.storyRequest.updateMany({
        where: { id, ownerId: user.id, status: { in: [RequestStatus.DRAFT, RequestStatus.PENDING, RequestStatus.SCRIPT_REVIEW, RequestStatus.FAILED] } },
        data: { status: RequestStatus.CANCELLED },
      });
      if (res.count === 0) throw new ConflictException('It is being generated or already published: it cannot be cancelled now');
      await this.credits.refund(tx, req.creditId);
      if (req.delivery) await tx.subscriptionDelivery.update({ where: { id: req.delivery.id }, data: { status: 'skipped' } });
    }, TX_OPTIONS);
    return this.get(user, id);
  }

  async list(user: AuthUser, q: RequestsQueryDto) {
    const where: Prisma.StoryRequestWhereInput = {
      ownerId: user.id,
      ...(q.status ? { status: q.status } : {}),
      ...(q.childId ? { childId: q.childId } : {}),
    };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.storyRequest.findMany({ where, select: requestSelect, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.limit, take: q.limit }),
      this.prisma.storyRequest.count({ where }),
    ]);
    return { data: data.map(flat), meta: buildMeta(total, q.page, q.limit) };
  }

  async get(user: AuthUser, id: number) {
    const r = await this.prisma.storyRequest.findFirst({ where: { id, ownerId: user.id }, select: { ...requestSelect, scriptText: true } });
    if (!r) throw new NotFoundException('Request not found');
    // The script is a surprise: the parent sees it only once the story is ready
    return { ...flat(r), scriptText: r.status === RequestStatus.PUBLISHED ? r.scriptText : null };
  }
}
