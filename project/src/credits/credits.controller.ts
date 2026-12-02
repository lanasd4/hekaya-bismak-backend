import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AuthUser } from '../common/types';
import { CreditsService } from './credits.service';

@ApiTags('Credits')
@ApiBearerAuth()
@Controller('credits')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.PARENT, Role.SCHOOL_ADMIN)
export class CreditsController {
  constructor(private credits: CreditsService) {}

  // { remaining: 3 }  - shown next to the "make my story" button
  @Get('balance')
  balance(@CurrentUser() user: AuthUser) {
    return this.credits.balance(user.id);
  }
}
