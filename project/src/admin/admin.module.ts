import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { StatsService } from './stats.service';

@Module({
  imports: [BullModule.registerQueue({ name: 'maintenance' }), NotificationsModule],
  controllers: [AdminController, DashboardController],
  providers: [AdminService, StatsService, DashboardService],
})
export class AdminModule {}
