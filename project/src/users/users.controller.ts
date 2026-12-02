import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Patch, Post, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums';
import { sendPrivateFile } from '../common/files/stream.util';
import { avatarUpload } from '../common/files/upload.util';
import { RolesGuard } from '../common/guards/roles.guard';
import { AccountService } from './account.service';
import { DeleteAccountDto } from './dto/delete-account.dto';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { AuthUser } from '../common/types';
import { UpdateMeDto } from './dto/update-me.dto';
import { UsersService } from './users.service';

@ApiTags('Users')
@ApiBearerAuth()
@Controller('users')
@UseGuards(JwtAuthGuard)
export class UsersController {
  constructor(
    private users: UsersService,
    private account: AccountService,
  ) {}

  @Post('me/avatar')
  @UseInterceptors(FileInterceptor('file', avatarUpload))
  avatar(@CurrentUser() user: AuthUser, @UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('file is required');
    return this.account.setAvatar(user.id, file);
  }

  @Get('me/avatar')
  async getAvatar(@CurrentUser() user: AuthUser, @Res() res: Response) {
    return sendPrivateFile(res, await this.account.avatarPath(user.id));
  }

  // "download my data"
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Get('me/export')
  export(@CurrentUser() user: AuthUser) {
    return this.account.export(user.id);
  }

  @Roles(Role.PARENT, Role.SCHOOL_ADMIN)
  @UseGuards(RolesGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(200)
  @Delete('me')
  remove(@CurrentUser() user: AuthUser, @Body() dto: DeleteAccountDto) {
    return this.account.erase(user.id, dto.password);
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.users.me(user.id);
  }

  @Patch('me')
  updateMe(@CurrentUser() user: AuthUser, @Body() dto: UpdateMeDto) {
    return this.users.updateMe(user.id, dto);
  }
}
