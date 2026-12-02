import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseIntPipe, Post, Query, RawBodyRequest, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { createHmac, timingSafeEqual } from 'crypto';
import { Request } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AuthUser } from '../common/types';
import { PrismaService } from '../prisma/prisma.service';
import { CreateAddressDto, CreateOrderDto, OrdersQueryDto, PayOrderDto } from './dto/order.dto';
import { OrdersService } from './orders.service';

@ApiTags('Orders')
@ApiBearerAuth()
@Controller('orders')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.PARENT, Role.SCHOOL_ADMIN)
export class OrdersController {
  constructor(private orders: OrdersService) {}

  // { items: [{ planId, quantity?, childId? | storyId+addressId | gift }] }
  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateOrderDto) {
    return this.orders.create(user, dto);
  }

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: OrdersQueryDto) {
    return this.orders.list(user.id, q);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.orders.get(user.id, id);
  }

  // 10 payment attempts per minute per IP
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post(':id/pay')
  pay(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: PayOrderDto) {
    return this.orders.pay(user, id, dto.simulateFailure === true);
  }

  @HttpCode(200)
  @Post(':id/cancel')
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.orders.cancel(user.id, id);
  }
}

@ApiTags('Shipping addresses')
@ApiBearerAuth()
@Controller('addresses')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.PARENT, Role.SCHOOL_ADMIN)
export class AddressesController {
  constructor(private orders: OrdersService) {}

  @Post() create(@CurrentUser() user: AuthUser, @Body() dto: CreateAddressDto) { return this.orders.createAddress(user.id, dto); }
  @Get() list(@CurrentUser() user: AuthUser) { return this.orders.listAddresses(user.id); }
  @Delete(':id') remove(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) { return this.orders.removeAddress(user.id, id); }
}

// ------------------------------------------------------------------ gateway webhook
@ApiTags('Payments')
@Controller('payments')
export class PaymentsWebhookController {
  constructor(
    private orders: OrdersService,
    private prisma: PrismaService,
  ) {}

  /**
   * The gateway tells us a payment succeeded (also covers the customer closing the browser mid-checkout).
   * Authenticated by an HMAC-SHA256 signature of the RAW body (header x-signature) with PAYMENT_WEBHOOK_SECRET.
   * Idempotent: a repeated event does nothing.
   */
  @Public()
  @HttpCode(200)
  @Post('webhook')
  async webhook(@Req() req: RawBodyRequest<Request>, @Headers('x-signature') signature: string | undefined, @Body() body: { providerRef?: string; idempotencyKey?: string; status?: string }) {
    const secret = process.env.PAYMENT_WEBHOOK_SECRET;
    if (!secret || !signature || !req.rawBody) throw new UnauthorizedException('Invalid signature');
    const expected = Buffer.from(createHmac('sha256', secret).update(req.rawBody).digest('hex'));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw new UnauthorizedException('Invalid signature');

    if (body.status === 'succeeded' && body.idempotencyKey) {
      const payment = await this.prisma.payment.findUnique({ where: { idempotencyKey: body.idempotencyKey }, select: { id: true } });
      if (payment) await this.orders.complete(payment.id, body.providerRef);
    }
    return { received: true };
  }
}
