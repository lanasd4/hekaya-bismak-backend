import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { SettingsService } from '../common/settings/settings.service';
import { DashboardService } from './dashboard.service';
import { AdminAccountsQueryDto, AdminRequestsQueryDto, AdminStoriesQueryDto, AnnouncementDto, AudienceQueryDto, OverviewQueryDto, UpdateSettingsDto } from './dto/dashboard.dto';

@ApiTags('Admin dashboard')
@ApiBearerAuth()
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class DashboardController {
  constructor(
    private dashboard: DashboardService,
    private settings: SettingsService,
  ) {}

  // screen 1: overview
  @Get('overview') overview(@Query() q: OverviewQueryDto) { return this.dashboard.overview(q.period); }
  @Get('story-requests') requests(@Query() q: AdminRequestsQueryDto) { return this.dashboard.requests(q); }
  @Post('announcements') announce(@Body() dto: AnnouncementDto) { return this.dashboard.announce(dto); }

  // screen 2: stories & content
  @Get('stories') stories(@Query() q: AdminStoriesQueryDto) { return this.dashboard.stories(q); }
  @Get('stories/:id') story(@Param('id', ParseIntPipe) id: number) { return this.dashboard.story(id); }
  @HttpCode(200) @Post('stories/:id/link/disable') disable(@Param('id', ParseIntPipe) id: number) { return this.dashboard.setStoryLink(id, false); }
  @HttpCode(200) @Post('stories/:id/link/enable') enable(@Param('id', ParseIntPipe) id: number) { return this.dashboard.setStoryLink(id, true); }

  // screen 3: users & schools
  @Get('accounts') accounts(@Query() q: AdminAccountsQueryDto) { return this.dashboard.accounts(q); }
  @Get('accounts/:id') account(@Param('id', ParseIntPipe) id: number) { return this.dashboard.account(id); }

  // screen 4: subscriptions, gifts and packages
  @Get('subscriptions') subscriptions(@Query() q: AudienceQueryDto) { return this.dashboard.subscriptions(q); }
  @Get('gifts') gifts(@Query() q: AudienceQueryDto) { return this.dashboard.gifts(q); }
  @Get('plans') plans(@Query() q: AudienceQueryDto) { return this.dashboard.plans(q); }
  @Delete('plans/:id') deletePlan(@Param('id', ParseIntPipe) id: number) { return this.dashboard.deletePlan(id); }

  // screen 5: settings & privacy
  @Get('settings') getSettings() { return this.settings.get(); }
  @Patch('settings') updateSettings(@Body() dto: UpdateSettingsDto) { return this.settings.update(dto); }
}
