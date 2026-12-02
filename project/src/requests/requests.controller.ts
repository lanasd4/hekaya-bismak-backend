import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AuthUser } from '../common/types';
import { CreateRequestDto, RequestsQueryDto } from './dto/request.dto';
import { RequestsService } from './requests.service';

@ApiTags('Story requests')
@ApiBearerAuth()
@Controller('requests')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.PARENT, Role.SCHOOL_ADMIN)
export class RequestsController {
  constructor(private requests: RequestsService) {}

  // "Make my story": spends one credit and sends the story to production (submit:false = save as draft)
  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateRequestDto) {
    return this.requests.create(user, dto);
  }

  // quick preview of the choices: saves nothing, spends nothing
  @HttpCode(200)
  @Post('preview')
  preview(@CurrentUser() user: AuthUser, @Body() dto: CreateRequestDto) {
    return this.requests.preview(user, dto);
  }

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: RequestsQueryDto) {
    return this.requests.list(user, q);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.requests.get(user, id);
  }

  @HttpCode(200)
  @Post(':id/submit')
  submit(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.requests.submit(user, id);
  }

  @HttpCode(200)
  @Post(':id/cancel')
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.requests.cancel(user, id);
  }
}
