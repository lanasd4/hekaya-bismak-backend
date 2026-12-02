import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AuthUser } from '../common/types';
import { UpdateSubscriptionDto } from './dto/subscription.dto';
import { SubscriptionsService } from './subscriptions.service';

// A subscription is BOUGHT through POST /orders (plan kind = subscription); here it is managed.
@ApiTags('Subscriptions')
@ApiBearerAuth()
@Controller('subscriptions')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.PARENT)
export class SubscriptionsController {
  constructor(private subs: SubscriptionsService) {}

  @Get() list(@CurrentUser() user: AuthUser) { return this.subs.list(user.id); }
  @Get(':id') get(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) { return this.subs.get(user.id, id); }
  @Patch(':id') update(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: UpdateSubscriptionDto) { return this.subs.update(user.id, id, dto); }
  @HttpCode(200) @Post(':id/pause') pause(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) { return this.subs.pause(user.id, id); }
  @HttpCode(200) @Post(':id/resume') resume(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) { return this.subs.resume(user.id, id); }
  @HttpCode(200) @Post(':id/cancel') cancel(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) { return this.subs.cancel(user.id, id); }
}
