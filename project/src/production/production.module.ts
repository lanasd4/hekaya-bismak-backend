import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProductionController } from './production.controller';
import { ProductionService } from './production.service';

@Module({
  imports: [NotificationsModule],
  controllers: [ProductionController],
  providers: [ProductionService],
})
export class ProductionModule {}
