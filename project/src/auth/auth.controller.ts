import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Client, ClientMeta } from '../common/decorators/client-meta.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { AuthUser } from '../common/types';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { ChangePasswordDto, ForgotPasswordDto, ResetPasswordDto } from './dto/password.dto';
import { RefreshDto } from './dto/refresh.dto';
import { RegisterDto } from './dto/register.dto';
import { PasswordService } from './password.service';
import { SessionsService } from './sessions.service';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private auth: AuthService,
    private sessions: SessionsService,
    private passwords: PasswordService,
  ) {}

  // At most 3 new accounts per hour from the same IP (fake-account farms)
  @Throttle({ default: { limit: 3, ttl: 3_600_000 } })
  @Public()
  @Post('register')
  register(@Body() dto: RegisterDto, @Client() meta: ClientMeta) {
    return this.auth.register(dto, meta);
  }

  // 5 attempts per minute per IP
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(200)
  @Public()
  @Post('login')
  login(@Body() dto: LoginDto, @Client() meta: ClientMeta) {
    return this.auth.login(dto, meta);
  }

  // Exchange the refresh token for a new access + refresh pair. The old refresh token dies.
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @HttpCode(200)
  @Public()
  @Post('refresh')
  refresh(@Body() dto: RefreshDto, @Client() meta: ClientMeta) {
    return this.auth.refresh(dto.refreshToken, meta);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @HttpCode(200)
  @Post('logout')
  logout(@CurrentUser() user: AuthUser) {
    return this.auth.logout(user);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @HttpCode(200)
  @Post('logout-all')
  logoutAll(@CurrentUser() user: AuthUser) {
    return this.auth.logoutAll(user);
  }

  // ----- device list -----

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get('sessions')
  listSessions(@CurrentUser() user: AuthUser) {
    return this.sessions.list(user);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Delete('sessions/:id')
  revokeSession(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.sessions.revokeOne(user.id, id);
  }

  // ----- passwords -----

  // Always answers 200 with the same message (never reveals whether the email exists)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @HttpCode(200)
  @Public()
  @Post('forgot-password')
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.passwords.forgot(dto.email);
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(200)
  @Public()
  @Post('reset-password')
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.passwords.reset(dto.token, dto.newPassword);
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(200)
  @Post('change-password')
  changePassword(@Body() dto: ChangePasswordDto, @CurrentUser() user: AuthUser) {
    return this.passwords.change(user, dto.currentPassword, dto.newPassword);
  }
}
