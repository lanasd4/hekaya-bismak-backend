import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AuthUser } from '../common/types';
import { PaginationDto } from '../common/dto/pagination.dto';
import { AdminService } from './admin.service';
import { AdminUsersQueryDto, CreateStaffDto } from './dto/admin.dto';
import { StatsService } from './stats.service';

@ApiTags('Admin')
@ApiBearerAuth()
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminController {
  constructor(
    private admin: AdminService,
    private stats: StatsService,
  ) {}

  // The dashboard page (cached for 5 minutes)
  @Get('stats') dashboard() { return this.stats.dashboard(); }

  // ?role=&banned=&search=&page=&limit=
  @Get('users') users(@Query() q: AdminUsersQueryDto) { return this.admin.listUsers(q); }

  @Get('orders') orders(@Query() q: PaginationDto) { return this.admin.listOrders(q); }
  @Get('subscriptions') subscriptions(@Query() q: PaginationDto) { return this.admin.listSubscriptions(q); }
  @Get('gifts') gifts(@Query() q: PaginationDto) { return this.admin.listGifts(q); }

  // Narrator / editor accounts
  @Post('staff') createStaff(@Body() dto: CreateStaffDto) { return this.admin.createStaff(dto); }

  @HttpCode(200) @Post('users/:id/ban') ban(@Param('id', ParseIntPipe) id: number, @CurrentUser() admin: AuthUser) { return this.admin.ban(id, admin); }
  @HttpCode(200) @Post('users/:id/unban') unban(@Param('id', ParseIntPipe) id: number) { return this.admin.unban(id); }

  // Runs the nightly job now (subscriptions, gift expiry, purge of deleted children ...). 202: done in the background.
  @HttpCode(202) @Post('maintenance/nightly') nightly() { return this.admin.runNightlyNow(); }
}
