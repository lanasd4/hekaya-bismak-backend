import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrintController, QrController } from './print.controller';
import { PrintService } from './print.service';

@Module({
  imports: [NotificationsModule],
  controllers: [PrintController, QrController],
  providers: [PrintService],
})
export class PrintModule {}
