import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OrdersModule } from '../orders/orders.module';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { MaintenanceProcessor, MaintenanceScheduler } from './maintenance.service';

@Module({
  imports: [BullModule.registerQueue({ name: 'maintenance' }), SubscriptionsModule, OrdersModule, AuthModule],
  providers: [MaintenanceScheduler, MaintenanceProcessor],
})
export class MaintenanceModule {}
