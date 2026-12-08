import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AuthUser } from '../common/types';
import { AdminCreateRequestDto, CreateSampleDto } from './dto/request.dto';
import { RequestsService } from './requests.service';

@ApiTags('Admin dashboard')
@ApiBearerAuth()
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminRequestsController {
  constructor(private requests: RequestsService) {}

  // a story made by the admin for one user (goes to that user's library)
  @Post('story-requests')
  createFor(@Body() dto: AdminCreateRequestDto) {
    return this.requests.createFor(dto);
  }

  // a general story for the home page
  @Post('sample-requests')
  createSample(@CurrentUser() admin: AuthUser, @Body() dto: CreateSampleDto) {
    return this.requests.createSample(admin, dto);
  }
}
