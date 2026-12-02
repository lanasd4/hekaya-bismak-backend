import { Module } from '@nestjs/common';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { AccountService } from './account.service';
import { PrivacyController } from './privacy.controller';

@Module({
  controllers: [UsersController, PrivacyController],
  providers: [UsersService, AccountService],
})
export class UsersModule {}
