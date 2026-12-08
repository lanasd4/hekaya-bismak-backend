import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import * as Joi from 'joi';
import { AdminModule } from './admin/admin.module';
import { AuthModule } from './auth/auth.module';
import { AutomationModule } from './automation/automation.module';
import { CatalogModule } from './catalog/catalog.module';
import { ChildrenModule } from './children/children.module';
import { CommonModule } from './common/common.module';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { CreditsModule } from './credits/credits.module';
import { GiftsModule } from './gifts/gifts.module';
import { HealthController } from './health/health.controller';
import { MaintenanceModule } from './maintenance/maintenance.module';
import { NotificationsModule } from './notifications/notifications.module';
import { OrdersModule } from './orders/orders.module';
import { PrintModule } from './print/print.module';
import { PrismaModule } from './prisma/prisma.module';
import { ProductionModule } from './production/production.module';
import { RequestsModule } from './requests/requests.module';
import { SchoolsModule } from './schools/schools.module';
import { StoriesModule } from './stories/stories.module';
import { SubscriptionsModule } from './subscriptions/subscriptions.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    // Fail at startup with a clear message (instead of failing later in the middle of a request) when a
    // required variable is missing. The defaults are the same ones the code already uses.
    ConfigModule.forRoot({
      isGlobal: true,
      validationSchema: Joi.object({
        NODE_ENV: Joi.string().valid('development', 'production', 'test').default('development'),
        PORT: Joi.number().default(3000),
        DATABASE_URL: Joi.string().required(),
        JWT_SECRET: Joi.string().min(32).required(),
        ACCESS_TOKEN_TTL_SECONDS: Joi.number().integer().min(60).default(900),
        REFRESH_TOKEN_TTL_DAYS: Joi.number().integer().min(1).default(7),
        RESET_TOKEN_TTL_MINUTES: Joi.number().integer().min(1).default(30),
        RESET_TOKEN_SECRET: Joi.string().min(32).allow('').optional(),
        FRONTEND_URL: Joi.string().allow('').optional(),
        PUBLIC_BASE_URL: Joi.string().allow('').optional(),
        BCRYPT_ROUNDS: Joi.number().integer().min(4).max(15).default(10),
        REDIS_HOST: Joi.string().default('localhost'),
        REDIS_PORT: Joi.number().default(6379),
        SMTP_HOST: Joi.string().allow('').optional(),
        SMTP_PORT: Joi.number().optional(),
        SMTP_USER: Joi.string().allow('').optional(),
        SMTP_PASS: Joi.string().allow('').optional(),
        CURRENCY: Joi.string().length(3).default('USD'),
        CREDIT_VALIDITY_DAYS: Joi.number().integer().min(1).default(365),
        GIFT_VALIDITY_DAYS: Joi.number().integer().min(1).default(365),
        PAYMENT_WEBHOOK_SECRET: Joi.string().min(16).allow('').optional(),
        CRON_TZ: Joi.string().allow('').optional(),
        // service key of the automation (n8n): at least 32 characters; without it the /automation routes answer 503
        AUTOMATION_API_KEY: Joi.string().min(32).allow('').optional(),
        N8N_WEBHOOK_URL: Joi.string().uri().allow('').optional(),
        AUTOMATION_LEASE_MINUTES: Joi.number().integer().min(1).default(15),
        AUTOMATION_MAX_ATTEMPTS: Joi.number().integer().min(1).default(5),
        MAX_REGENERATIONS: Joi.number().integer().min(0).default(3),
        MAX_RETRIES: Joi.number().integer().min(0).default(3),
      }),
    }),
    // 100 requests per minute per IP, applied to the whole API (auth / payment / public routes have stricter limits)
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]),
    BullModule.forRoot({
      connection: {
        host: process.env.REDIS_HOST ?? 'localhost',
        port: Number(process.env.REDIS_PORT ?? 6379),
      },
    }),
    PrismaModule,
    CommonModule,
    AuthModule,
    UsersModule,
    ChildrenModule,
    CatalogModule,
    CreditsModule,
    RequestsModule,
    ProductionModule,
    AutomationModule,
    StoriesModule,
    PrintModule,
    OrdersModule,
    SubscriptionsModule,
    GiftsModule,
    SchoolsModule,
    NotificationsModule,
    AdminModule,
    MaintenanceModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
