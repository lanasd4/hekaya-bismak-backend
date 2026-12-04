import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NotificationType, OrgStatus, StoryStatus } from '../common/enums';
import { buildMeta } from '../common/types';
import { linkCode } from '../common/utils/crypto.util';
import { StoriesService } from '../stories/stories.service';
import * as QRCode from 'qrcode';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { AssignStoryDto, CreateClassroomDto, CreateSchoolDto, SchoolsQueryDto } from './dto/school.dto';

@Injectable()
export class SchoolsService {
  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
    private storyLinks: StoriesService,
  ) {}

  /** A school starts `pending`: an admin verifies it is a real institution before it can buy packages. */
  create(ownerId: number, dto: CreateSchoolDto) {
    return this.prisma.organization.create({ data: { ownerId, name: dto.name.trim(), type: dto.type, city: dto.city?.trim(), country: dto.country?.trim() } });
  }

  mine(ownerId: number) {
    return this.prisma.organization.findMany({ where: { ownerId }, include: { classrooms: { select: { id: true, name: true, grade: true } } }, orderBy: { createdAt: 'desc' } });
  }

  private async requireOrg(ownerId: number, id: number) {
    const org = await this.prisma.organization.findFirst({ where: { id, ownerId } });
    if (!org) throw new NotFoundException('School not found');
    return org;
  }

  private async requireClassroom(ownerId: number, id: number) {
    const c = await this.prisma.classroom.findFirst({ where: { id, organization: { ownerId } }, include: { organization: { select: { status: true } } } });
    if (!c) throw new NotFoundException('Classroom not found');
    return c;
  }

  async createClassroom(ownerId: number, orgId: number, dto: CreateClassroomDto) {
    await this.requireOrg(ownerId, orgId);
    return this.prisma.classroom.create({ data: { organizationId: orgId, name: dto.name.trim(), grade: dto.grade?.trim() } });
  }

  async listClassrooms(ownerId: number, orgId: number) {
    await this.requireOrg(ownerId, orgId);
    return this.prisma.classroom.findMany({ where: { organizationId: orgId }, orderBy: { name: 'asc' } });
  }

  async removeClassroom(ownerId: number, id: number) {
    await this.requireClassroom(ownerId, id);
    await this.prisma.classroom.delete({ where: { id } });
    return { message: 'Classroom deleted' };
  }

  // ------------------------------ class stories (service 103) ------------------------------

  /** Plays in this class: a story the school owns (made for any class) can be assigned to many classes. */
  async assign(ownerId: number, classroomId: number, dto: AssignStoryDto) {
    await this.requireClassroom(ownerId, classroomId);
    const story = await this.prisma.story.findFirst({ where: { id: dto.storyId, ownerId, status: StoryStatus.PUBLISHED }, select: { id: true } });
    if (!story) throw new NotFoundException('Story not found');
    try {
      await this.prisma.classroomStory.create({ data: { classroomId, storyId: story.id } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('This story is already assigned to the class');
      throw e;
    }
    return { message: 'Story assigned' };
  }

  async unassign(ownerId: number, classroomId: number, storyId: number) {
    await this.requireClassroom(ownerId, classroomId);
    const res = await this.prisma.classroomStory.deleteMany({ where: { classroomId, storyId } });
    if (res.count === 0) throw new NotFoundException('Story is not assigned to this class');
    return { message: 'Story removed from the class' };
  }

  async classStories(ownerId: number, classroomId: number) {
    await this.requireClassroom(ownerId, classroomId);
    const rows = await this.prisma.classroomStory.findMany({
      where: { classroomId, story: { status: StoryStatus.PUBLISHED } },
      select: { assignedAt: true, story: { select: { id: true, title: true, durationSeconds: true } } },
      orderBy: { assignedAt: 'desc' },
    });
    return rows.map((r) => ({ ...r.story, assignedAt: r.assignedAt, audioUrl: `/stories/${r.story.id}/audio` }));
  }

  // ------------------------------ class link + printable QR cards ------------------------------

  /** Creates the class link, or replaces it (the old one stops working). */
  async createLink(ownerId: number, classroomId: number) {
    await this.requireClassroom(ownerId, classroomId);
    const code = linkCode() + linkCode();
    await this.prisma.classroom.update({ where: { id: classroomId }, data: { linkCode: code } });
    const base = (process.env.PUBLIC_BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
    return { code, url: `${base}/class/${code}` };
  }

  async removeLink(ownerId: number, classroomId: number) {
    await this.requireClassroom(ownerId, classroomId);
    await this.prisma.classroom.update({ where: { id: classroomId }, data: { linkCode: null } });
    return { message: 'Class link disabled' };
  }

  /** Public page of a class: only titles and per-story public links. */
  async openClass(code: string) {
    const c = await this.prisma.classroom.findUnique({
      where: { linkCode: code },
      select: {
        name: true,
        organization: { select: { name: true, status: true } },
        stories: { where: { story: { status: StoryStatus.PUBLISHED, linkDisabled: false } }, select: { story: { select: { id: true, title: true, durationSeconds: true } } }, orderBy: { assignedAt: 'desc' } },
      },
    });
    if (!c || c.organization.status !== OrgStatus.ACTIVE) throw new NotFoundException('This link is not valid');
    const stories = await Promise.all(
      c.stories.map(async ({ story }) => ({ title: story.title, durationSeconds: story.durationSeconds, url: this.storyLinks.shortUrl(await this.storyLinks.ensureLinkCode(story.id)) })),
    );
    return { classroom: c.name, school: c.organization.name, stories };
  }

  /** One printable page with a QR card per class story (browser: Print -> Save as PDF). */
  async cardsHtml(ownerId: number, classroomId: number): Promise<string> {
    const classroom = await this.requireClassroom(ownerId, classroomId);
    const stories = await this.classStories(ownerId, classroomId);
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const cards = await Promise.all(
      stories.map(async (s) => {
        const url = this.storyLinks.shortUrl(await this.storyLinks.ensureLinkCode(s.id));
        const qr = await QRCode.toString(url, { type: 'svg', margin: 1 });
        return `<figure>${qr}<figcaption><b>${esc(s.title)}</b><br><span dir="ltr">${esc(url)}</span></figcaption></figure>`;
      }),
    );
    return `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>${esc(classroom.name)}</title>
<style>body{font-family:Tahoma,Arial,sans-serif;margin:8mm}main{display:grid;grid-template-columns:1fr 1fr;gap:6mm}figure{margin:0;border:1px dashed #3a2fd1;border-radius:4mm;padding:4mm;text-align:center;break-inside:avoid}svg{width:45mm;height:45mm}span{font-size:9pt}</style>
<h1>${esc(classroom.name)}</h1><main>${cards.join('') || '<p>لا توجد قصص لهذا الصف بعد</p>'}</main></html>`;
  }

  // ------------------------------ admin ------------------------------

  async listAll(q: SchoolsQueryDto) {
    const where: Prisma.OrganizationWhereInput = q.status ? { status: q.status } : {};
    const [data, total] = await this.prisma.$transaction([
      this.prisma.organization.findMany({ where, include: { owner: { select: { id: true, name: true, email: true } } }, orderBy: { createdAt: 'asc' }, skip: (q.page - 1) * q.limit, take: q.limit }),
      this.prisma.organization.count({ where }),
    ]);
    return { data, meta: buildMeta(total, q.page, q.limit) };
  }

  async setStatus(id: number, status: string) {
    const org = await this.prisma.organization.findUnique({ where: { id }, select: { ownerId: true, name: true } });
    if (!org) throw new NotFoundException('School not found');
    const created = await this.prisma.$transaction(async (tx) => {
      await tx.organization.update({ where: { id }, data: { status } });
      if (status !== OrgStatus.ACTIVE) return [];
      return this.notifications.createMany(tx, [{ userId: org.ownerId, type: NotificationType.ORG_APPROVED, title: 'Your school was approved ✅', body: org.name, email: true }]);
    });
    await this.notifications.dispatch(created);
    return { message: `School is now ${status}` };
  }
}
