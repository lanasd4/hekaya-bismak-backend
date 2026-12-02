import { Module } from '@nestjs/common';
import { CreditsModule } from '../credits/credits.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { AddressesController, OrdersController, PaymentsWebhookController } from './orders.controller';
import { OrdersService } from './orders.service';
import { PaymentProvider, SandboxPaymentProvider } from './payment.provider';

@Module({
  imports: [CreditsModule, NotificationsModule, SubscriptionsModule],
  controllers: [OrdersController, AddressesController, PaymentsWebhookController],
  providers: [OrdersService, { provide: PaymentProvider, useClass: SandboxPaymentProvider }],
  exports: [OrdersService],
})
export class OrdersModule {}
