import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { StatsService } from './stats.service';

@Module({
  imports: [BullModule.registerQueue({ name: 'maintenance' })],
  controllers: [AdminController],
  providers: [AdminService, StatsService],
})
export class AdminModule {}
