import { Module } from '@nestjs/common';
import { CreditsModule } from '../credits/credits.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProductionController } from './production.controller';
import { ProductionService } from './production.service';

@Module({
  imports: [NotificationsModule, CreditsModule],
  controllers: [ProductionController],
  providers: [ProductionService],
})
export class ProductionModule {}
