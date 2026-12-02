import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseIntPipe, Patch, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums';
import { sendPrivateFile } from '../common/files/stream.util';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AuthUser } from '../common/types';
import { FavoriteDto, LibraryFeedQueryDto, LibraryQueryDto, ListenDto, ProgressDto, RateDto, ShareDto } from './dto/story.dto';
import { LibraryService } from './library.service';
import { StoryExtrasService } from './story-extras.service';
import { StoriesService } from './stories.service';

@ApiTags('Stories (library)')
@ApiBearerAuth()
@Controller('stories')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.PARENT, Role.SCHOOL_ADMIN, Role.ADMIN)
export class StoriesController {
  constructor(
    private stories: StoriesService,
    private extras: StoryExtrasService,
  ) {}

  // ?childId=&search=&page=&limit=
  @Get()
  library(@CurrentUser() user: AuthUser, @Query() q: LibraryQueryDto) {
    return this.stories.library(user, q);
  }

  // Declared before ':id' so "shares" is never parsed as an id
  @Delete('shares/:shareId')
  revokeShare(@CurrentUser() user: AuthUser, @Param('shareId', ParseIntPipe) shareId: number) {
    return this.stories.revokeShare(user, shareId);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.stories.get(user, id);
  }

  // Private audio, supports Range requests (seeking). The player must send the Authorization header
  // (native players can; for a plain <audio> tag use a share link or the QR link instead).
  @Get(':id/audio')
  async audio(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Res() res: Response) {
    const s = await this.stories.requireReadable(user, id);
    return sendPrivateFile(res, s.audioPath);
  }

  @Get(':id/cover')
  async cover(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Res() res: Response) {
    const s = await this.stories.requireReadable(user, id);
    if (!s.coverPath) throw new NotFoundException('This story has no cover yet');
    return sendPrivateFile(res, s.coverPath);
  }

  // heart button
  @Patch(':id/favorite')
  favorite(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: FavoriteDto) {
    return this.extras.setFavorite(user, id, dto.favorite);
  }

  // "continue listening": send where the child stopped
  @Put(':id/progress')
  progress(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: ProgressDto) {
    return this.extras.saveProgress(user, id, dto.seconds);
  }

  // QR code image (SVG, not JSON) of the story's public short link
  @Get(':id/qr.svg')
  async qr(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Res() res: Response) {
    res.type('image/svg+xml').send(await this.extras.qrSvg(user, id));
  }

  // printable A5 card (SVG): ?lang=ar|en
  @Get(':id/card.svg')
  async card(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Query('lang') lang: string, @Res() res: Response) {
    res.type('image/svg+xml').send(await this.extras.cardSvg(user, id, lang === 'en' ? 'en' : 'ar'));
  }

  // old QR / link stops working, a new one is created
  @HttpCode(200)
  @Post(':id/link/rotate')
  rotate(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.extras.rotateLink(user, id);
  }

  @Post(':id/rate')
  rate(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: RateDto) {
    return this.stories.rate(user, id, dto);
  }

  @HttpCode(200)
  @Post(':id/listen')
  listen(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: ListenDto) {
    return this.stories.listen(user, id, dto);
  }

  // Family sharing link (e.g. grandparents abroad)
  @Post(':id/share')
  share(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: ShareDto) {
    return this.stories.createShare(user, id, dto.days);
  }

  @Get(':id/shares')
  shares(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.stories.listShares(user, id);
  }
}

// ------------------------------------------------------------------ public share links (no login)
@ApiTags('Public links')
@Controller('shared')
export class SharedController {
  constructor(private stories: StoriesService) {}

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get(':token')
  open(@Param('token') token: string) {
    return this.stories.openShare(token);
  }

  @Public()
  @Throttle({ default: { limit: 120, ttl: 60_000 } }) // audio players send several Range requests
  @Get(':token/audio')
  async audio(@Param('token') token: string, @Res() res: Response) {
    return sendPrivateFile(res, await this.stories.shareAudioPath(token));
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get(':token/cover')
  async cover(@Param('token') token: string, @Res() res: Response) {
    const share = await this.stories.resolveShare(token);
    if (!share.story.coverPath) throw new NotFoundException('No cover');
    return sendPrivateFile(res, share.story.coverPath);
  }
}

// ------------------------------------------------------------------ the "My library" page
@ApiTags('Library')
@ApiBearerAuth()
@Controller('library')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.PARENT, Role.SCHOOL_ADMIN)
export class LibraryController {
  constructor(private library: LibraryService) {}

  // Header card: plan, children, listening minutes, stories this month, credits used
  @Get('summary')
  summary(@CurrentUser() user: AuthUser) {
    return this.library.summary(user.id);
  }

  // Cards of finished stories AND stories in production, with tab counts in meta.counts
  // ?status=all|completed|in_production|favorites &search= &sort=newest|oldest|title|duration &childId= &page= &limit=
  @Get()
  feed(@CurrentUser() user: AuthUser, @Query() q: LibraryFeedQueryDto) {
    return this.library.feed(user.id, q);
  }
}

// ------------------------------------------------------------------ the short link / QR on a story page (no login)
@ApiTags('Public links')
@Controller('l')
export class StoryLinkController {
  constructor(private extras: StoryExtrasService) {}

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get(':code')
  open(@Param('code') code: string) {
    return this.extras.openLink(code);
  }

  @Public()
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Get(':code/audio')
  async audio(@Param('code') code: string, @Res() res: Response) {
    return sendPrivateFile(res, (await this.extras.resolveLink(code)).audioPath);
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get(':code/cover')
  async cover(@Param('code') code: string, @Res() res: Response) {
    const s = await this.extras.resolveLink(code);
    if (!s.coverPath) throw new NotFoundException('No cover');
    return sendPrivateFile(res, s.coverPath);
  }
}
