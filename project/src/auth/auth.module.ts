import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ACCESS_TOKEN_TTL_SECONDS, getJwtSecret } from '../common/config/jwt.config';
import { NotificationsModule } from '../notifications/notifications.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './jwt.strategy';
import { PasswordService } from './password.service';
import { SessionsService } from './sessions.service';

@Module({
  imports: [
    PassportModule,
    NotificationsModule,
    // Short-lived access token (minutes). Long sessions come from the rotating refresh token.
    JwtModule.register({
      secret: getJwtSecret(),
      signOptions: { expiresIn: ACCESS_TOKEN_TTL_SECONDS() },
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, SessionsService, PasswordService, JwtStrategy],
  exports: [SessionsService],
})
export class AuthModule {}
