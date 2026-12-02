import { Module } from '@nestjs/common';
import { CreditsModule } from '../credits/credits.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { GiftsController } from './gifts.controller';
import { GiftsService } from './gifts.service';

@Module({
  imports: [CreditsModule, NotificationsModule, SubscriptionsModule],
  controllers: [GiftsController],
  providers: [GiftsService],
})
export class GiftsModule {}
