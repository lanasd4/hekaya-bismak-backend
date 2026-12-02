import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { Public } from '../common/decorators/public.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { OrgStatus, Role } from '../common/enums';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AuthUser } from '../common/types';
import { AssignStoryDto, CreateClassroomDto, CreateSchoolDto, SchoolsQueryDto } from './dto/school.dto';
import { SchoolsService } from './schools.service';

@ApiTags('Schools & nurseries')
@ApiBearerAuth()
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class SchoolsController {
  constructor(private schools: SchoolsService) {}

  @Roles(Role.SCHOOL_ADMIN) @Post('schools') create(@CurrentUser() u: AuthUser, @Body() dto: CreateSchoolDto) { return this.schools.create(u.id, dto); }
  @Roles(Role.SCHOOL_ADMIN) @Get('schools/mine') mine(@CurrentUser() u: AuthUser) { return this.schools.mine(u.id); }
  @Roles(Role.SCHOOL_ADMIN) @Post('schools/:id/classrooms') addClass(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: CreateClassroomDto) { return this.schools.createClassroom(u.id, id, dto); }
  @Roles(Role.SCHOOL_ADMIN) @Get('schools/:id/classrooms') classes(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number) { return this.schools.listClassrooms(u.id, id); }
  @Roles(Role.SCHOOL_ADMIN) @Delete('classrooms/:id') removeClass(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number) { return this.schools.removeClassroom(u.id, id); }

  @Roles(Role.SCHOOL_ADMIN) @Post('classrooms/:id/stories') assign(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: AssignStoryDto) { return this.schools.assign(u.id, id, dto); }
  @Roles(Role.SCHOOL_ADMIN) @Get('classrooms/:id/stories') stories(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number) { return this.schools.classStories(u.id, id); }
  @Roles(Role.SCHOOL_ADMIN) @Delete('classrooms/:id/stories/:storyId') unassign(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number, @Param('storyId', ParseIntPipe) storyId: number) { return this.schools.unassign(u.id, id, storyId); }

  @Roles(Role.SCHOOL_ADMIN) @Post('classrooms/:id/link') createLink(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number) { return this.schools.createLink(u.id, id); }
  @Roles(Role.SCHOOL_ADMIN) @Delete('classrooms/:id/link') removeLink(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number) { return this.schools.removeLink(u.id, id); }
  @Roles(Role.SCHOOL_ADMIN) @Get('classrooms/:id/cards.html') async cards(@CurrentUser() u: AuthUser, @Param('id', ParseIntPipe) id: number, @Res() res: Response) { res.type('html').send(await this.schools.cardsHtml(u.id, id)); }
  @Public() @Throttle({ default: { limit: 60, ttl: 60_000 } }) @Get('class/:code') openClass(@Param('code') code: string) { return this.schools.openClass(code); }

  // ---- admin: verify institutions ----
  @Roles(Role.ADMIN) @Get('manage/schools') all(@Query() q: SchoolsQueryDto) { return this.schools.listAll(q); }
  @Roles(Role.ADMIN) @HttpCode(200) @Post('manage/schools/:id/approve') approve(@Param('id', ParseIntPipe) id: number) { return this.schools.setStatus(id, OrgStatus.ACTIVE); }
  @Roles(Role.ADMIN) @HttpCode(200) @Post('manage/schools/:id/suspend') suspend(@Param('id', ParseIntPipe) id: number) { return this.schools.setStatus(id, OrgStatus.SUSPENDED); }
}
