import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { AutomationController } from './automation.controller';
import { AutomationKeyGuard } from './automation-key.guard';
import { AutomationService } from './automation.service';

@Module({
  imports: [NotificationsModule],
  controllers: [AutomationController],
  providers: [AutomationService, AutomationKeyGuard],
})
export class AutomationModule {}
