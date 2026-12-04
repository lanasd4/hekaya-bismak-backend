import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CreditsService } from '../credits/credits.service';
import { CreditSource, NotificationType, OrderStatus, OrgStatus, PaymentStatus, PlanKind, PrintStatus, Role, StoryStatus } from '../common/enums';
import { DEFAULT_CURRENCY, money, ZERO } from '../common/money';
import { AuthUser, buildMeta, Tx, TX_OPTIONS } from '../common/types';
import { giftCode, shortToken } from '../common/utils/crypto.util';
import { addDays } from '../common/utils/query.util';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { CreateAddressDto, CreateOrderDto, OrderItemDto, OrdersQueryDto } from './dto/order.dto';
import { PaymentProvider } from './payment.provider';
import { SettingsService } from '../common/settings/settings.service';

const CREDIT_VALIDITY_DAYS = () => Number(process.env.CREDIT_VALIDITY_DAYS ?? 365);
const GIFT_VALIDITY_DAYS = () => Number(process.env.GIFT_VALIDITY_DAYS ?? 365);

// Which account type may buy which plan kind
const ALLOWED: Record<string, string[]> = {
  [Role.PARENT]: [PlanKind.SINGLE_STORY, PlanKind.SUBSCRIPTION, PlanKind.PRINT_CARD],
  [Role.SCHOOL_ADMIN]: [PlanKind.SCHOOL_PACKAGE, PlanKind.PRINT_CARD],
};

const orderSelect = {
  id: true,
  status: true,
  total: true,
  currency: true,
  createdAt: true,
  paidAt: true,
  items: { select: { id: true, quantity: true, unitPrice: true, lineTotal: true, plan: { select: { id: true, code: true, name: true, kind: true } } } },
} satisfies Prisma.OrderSelect;

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private prisma: PrismaService,
    private credits: CreditsService,
    private subscriptions: SubscriptionsService,
    private notifications: NotificationsService,
    private provider: PaymentProvider,
    private settings: SettingsService,
  ) {}

  // ------------------------------ shipping addresses ------------------------------

  createAddress(userId: number, dto: CreateAddressDto) {
    return this.prisma.shippingAddress.create({ data: { userId, ...dto } });
  }
  listAddresses(userId: number) {
    return this.prisma.shippingAddress.findMany({ where: { userId }, orderBy: { id: 'desc' } });
  }
  async removeAddress(userId: number, id: number) {
    const res = await this.prisma.shippingAddress.deleteMany({ where: { id, userId } });
    if (res.count === 0) throw new NotFoundException('Address not found');
    return { message: 'Address deleted' };
  }

  // ------------------------------ create ------------------------------

  /**
   * Validates every line against what the account is allowed to buy and owns (child / story / address / school),
   * SNAPSHOTS the plan prices, and (for printed cards) creates the card in `awaiting_payment`.
   * Nothing is granted until the payment succeeds.
   */
  async create(user: AuthUser, dto: CreateOrderDto) {
    const allowed = ALLOWED[user.role];
    if (!allowed) throw new ForbiddenException('This account type cannot place orders');

    if (dto.items.some((i) => i.gift) && !(await this.settings.get()).allowStoryGifting) throw new ForbiddenException('Gifting is currently turned off');

    const planIds = [...new Set(dto.items.map((i) => i.planId))];
    const plans = await this.prisma.pricingPlan.findMany({ where: { id: { in: planIds }, isActive: true } });
    if (plans.length !== planIds.length) throw new BadRequestException('Unknown or inactive plan');
    const planById = new Map(plans.map((p) => [p.id, p]));

    if (user.role === Role.SCHOOL_ADMIN && dto.items.some((i) => planById.get(i.planId)!.kind === PlanKind.SCHOOL_PACKAGE)) {
      const org = await this.prisma.organization.findFirst({ where: { ownerId: user.id, status: OrgStatus.ACTIVE }, select: { id: true } });
      if (!org) throw new ForbiddenException('Your school is not approved yet');
    }

    let total = ZERO;
    const rows: (Prisma.OrderItemUncheckedCreateWithoutOrderInput & { _print?: boolean })[] = [];
    for (const item of dto.items) {
      const plan = planById.get(item.planId)!;
      if (!allowed.includes(plan.kind)) throw new ForbiddenException(`Your account type cannot buy "${plan.kind}" plans`);
      await this.validateItem(user, item, plan.kind, plan.isFamily);
      const qty = item.quantity ?? 1;
      // a gift can carry a discount set on the plan (e.g. 25% off): the snapshot price is the discounted one
      const unit = item.gift && plan.giftDiscountPercent ? money(plan.price).mul(100 - plan.giftDiscountPercent).div(100).toDecimalPlaces(2) : money(plan.price);
      const lineTotal = unit.mul(qty);
      total = total.plus(lineTotal);
      rows.push({
        planId: plan.id,
        quantity: qty,
        unitPrice: unit,
        lineTotal,
        childId: item.childId,
        storyId: item.storyId,
        addressId: item.addressId,
        giftRecipientName: item.gift?.recipientName.trim(),
        giftRecipientEmail: item.gift?.recipientEmail?.toLowerCase(),
        giftMessage: item.gift?.message?.trim(),
        _print: plan.kind === PlanKind.PRINT_CARD,
      });
    }

    const order = await this.prisma.$transaction(async (tx) => {
      const created = await tx.order.create({
        data: { userId: user.id, total, currency: DEFAULT_CURRENCY(), items: { create: rows.map(({ _print, ...r }) => r) } },
        select: { id: true, items: { select: { id: true, storyId: true, addressId: true, quantity: true }, orderBy: { id: 'asc' } } },
      });
      for (const [i, r] of rows.entries()) {
        if (!r._print) continue;
        const it = created.items[i];
        await tx.printCard.create({ data: { storyId: it.storyId!, addressId: it.addressId!, orderItemId: it.id, quantity: it.quantity, qrToken: shortToken(), status: PrintStatus.AWAITING_PAYMENT } });
      }
      return created;
    }, TX_OPTIONS);
    return this.get(user.id, order.id);
  }

  private async validateItem(user: AuthUser, item: OrderItemDto, kind: string, isFamily: boolean) {
    const qty = item.quantity ?? 1;
    if (item.gift && kind !== PlanKind.SINGLE_STORY && kind !== PlanKind.SUBSCRIPTION) throw new BadRequestException('Only a story or a subscription can be a gift');
    switch (kind) {
      case PlanKind.SINGLE_STORY:
        if (item.childId || item.storyId || item.addressId) throw new BadRequestException('A story credit needs no child / story / address');
        if (qty > 10) throw new BadRequestException('At most 10 stories per order line');
        break;
      case PlanKind.SCHOOL_PACKAGE:
        if (item.gift || item.childId || item.storyId || item.addressId) throw new BadRequestException('A school package takes no extra fields');
        break;
      case PlanKind.SUBSCRIPTION: {
        if (qty > 12) throw new BadRequestException('At most 12 periods per order line');
        if (item.gift) {
          if (item.childId) throw new BadRequestException('A gifted subscription cannot name a child: the recipient chooses it when redeeming');
          break;
        }
        if (isFamily) {
          if (item.childId) throw new BadRequestException('A family subscription covers all children: send no childId');
          break;
        }
        if (!item.childId) throw new BadRequestException('childId is required for a subscription');
        const child = await this.prisma.child.findFirst({ where: { id: item.childId, ownerId: user.id, deletedAt: null }, select: { id: true } });
        if (!child) throw new NotFoundException('Child profile not found');
        break;
      }
      case PlanKind.PRINT_CARD: {
        if (item.gift) throw new BadRequestException('A printed card cannot be a gift item');
        if (!item.storyId || !item.addressId) throw new BadRequestException('storyId and addressId are required for a printed card');
        const [story, address] = await Promise.all([
          this.prisma.story.findFirst({ where: { id: item.storyId, ownerId: user.id, status: StoryStatus.PUBLISHED }, select: { id: true } }),
          this.prisma.shippingAddress.findFirst({ where: { id: item.addressId, userId: user.id }, select: { id: true } }),
        ]);
        if (!story) throw new NotFoundException('Story not found');
        if (!address) throw new NotFoundException('Address not found');
        break;
      }
    }
  }

  // ------------------------------ pay ------------------------------

  /**
   * Charge -> fulfil. The gateway is called OUTSIDE any database transaction (never hold row locks while waiting
   * for a network call), and the `payments` row guards against double charging:
   *   - idempotency_key = "order-<id>" is UNIQUE: a double click finds the same payment row;
   *   - status `initiated` means "a charge is in flight": a concurrent request gets 409 instead of charging twice;
   *   - after the gateway answers, ONE transaction flips payment + order (conditional updates) and grants everything.
   */
  async pay(user: AuthUser, orderId: number, simulateFailure = false) {
    const order = await this.prisma.order.findFirst({ where: { id: orderId, userId: user.id }, select: { id: true, status: true, total: true, currency: true } });
    if (!order) throw new NotFoundException('Order not found');
    if (order.status === OrderStatus.PAID) return this.get(user.id, orderId); // already paid: idempotent
    if (order.status !== OrderStatus.PENDING) throw new ConflictException(`A ${order.status} order cannot be paid`);

    const key = `order-${order.id}`;
    let payment = await this.prisma.payment.findUnique({ where: { idempotencyKey: key } });
    if (!payment) {
      try {
        payment = await this.prisma.payment.create({ data: { orderId: order.id, provider: this.provider.name, idempotencyKey: key, amount: order.total, status: PaymentStatus.INITIATED } });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('A payment for this order is already in progress');
        throw e;
      }
    } else {
      // retry after a failed attempt: claim it again atomically
      const claimed = await this.prisma.payment.updateMany({ where: { id: payment.id, status: PaymentStatus.FAILED }, data: { status: PaymentStatus.INITIATED } });
      if (claimed.count === 0) throw new ConflictException('A payment for this order is already in progress');
    }

    const result = await this.provider.charge({ amount: order.total.toString(), currency: order.currency, idempotencyKey: key, simulateFailure });
    if (!result.ok) {
      await this.prisma.payment.update({ where: { id: payment.id }, data: { status: PaymentStatus.FAILED } });
      throw new HttpPaymentFailed(result.failureReason);
    }
    await this.complete(payment.id, result.providerRef);
    return this.get(user.id, orderId);
  }

  /** Marks a charge as succeeded and fulfils the order. Safe to call twice (the webhook may arrive after pay()). */
  async complete(paymentId: number, providerRef?: string): Promise<void> {
    const created = await this.prisma.$transaction(async (tx) => {
      const payment = await tx.payment.findUniqueOrThrow({ where: { id: paymentId }, select: { orderId: true } });
      const flipped = await tx.payment.updateMany({
        where: { id: paymentId, status: { in: [PaymentStatus.INITIATED, PaymentStatus.FAILED] } },
        data: { status: PaymentStatus.SUCCEEDED, providerRef, completedAt: new Date() },
      });
      if (flipped.count === 0) return null; // already completed
      const paid = await tx.order.updateMany({ where: { id: payment.orderId, status: OrderStatus.PENDING }, data: { status: OrderStatus.PAID, paidAt: new Date() } });
      if (paid.count === 0) throw new ConflictException('Order is not pending');
      return this.fulfil(tx, payment.orderId);
    }, TX_OPTIONS);
    if (!created) return;
    await this.notifications.dispatch(created.notifications);
    // Only AFTER the commit: never e-mail a code that the database does not have yet. A queue failure here is
    // logged, not thrown: the payment is already final and the purchaser can re-send from POST /gifts/:id/resend.
    for (const id of created.giftIds) await this.notifications.enqueueGiftEmail(id);
  }

  /** Grants what was bought: credits, subscriptions, gift cards, printing queue. Runs inside the payment transaction. */
  private async fulfil(tx: Tx, orderId: number) {
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: { include: { plan: true } } } });
    const giftIds: number[] = []; // gift cards created here that have a recipient e-mail
    for (const item of order.items) {
      const plan = item.plan;
      if (item.giftRecipientName) {
        const gift = await tx.giftCard.create({
          data: {
            code: giftCode(),
            planId: plan.id,
            purchaserId: order.userId,
            orderItemId: item.id,
            recipientName: item.giftRecipientName,
            recipientEmail: item.giftRecipientEmail,
            message: item.giftMessage,
            expiresAt: addDays(new Date(), GIFT_VALIDITY_DAYS()),
          },
        });
        if (gift.recipientEmail) giftIds.push(gift.id);
        continue;
      }
      switch (plan.kind) {
        case PlanKind.SINGLE_STORY:
        case PlanKind.SCHOOL_PACKAGE:
          await this.credits.grant(tx, {
            userId: order.userId,
            orderItemId: item.id,
            source: plan.kind === PlanKind.SCHOOL_PACKAGE ? CreditSource.SCHOOL_PACKAGE : CreditSource.PURCHASE,
            granted: plan.storiesIncluded * item.quantity,
            expiresAt: addDays(new Date(), CREDIT_VALIDITY_DAYS()),
          });
          break;
        case PlanKind.SUBSCRIPTION:
          await this.subscriptions.activate(tx, { userId: order.userId, childId: item.childId ?? null, planId: plan.id, periodDays: plan.periodDays! * item.quantity });
          break;
        case PlanKind.PRINT_CARD:
          await tx.printCard.updateMany({ where: { orderItemId: item.id, status: PrintStatus.AWAITING_PAYMENT }, data: { status: PrintStatus.QUEUED } });
          break;
      }
    }
    const notifications = await this.notifications.createMany(tx, [
      { userId: order.userId, type: NotificationType.ORDER_PAID, title: 'Payment received. Thank you!', body: `Order #${order.id}`, data: { orderId: order.id }, email: true },
    ]);
    return { notifications, giftIds };
  }

  // ------------------------------ read ------------------------------

  async list(userId: number, q: OrdersQueryDto) {
    const where: Prisma.OrderWhereInput = { userId, ...(q.status ? { status: q.status } : {}) };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.order.findMany({ where, select: orderSelect, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.limit, take: q.limit }),
      this.prisma.order.count({ where }),
    ]);
    return { data, meta: buildMeta(total, q.page, q.limit) };
  }

  async get(userId: number, id: number) {
    const order = await this.prisma.order.findFirst({
      where: { id, userId },
      select: orderSelect,
    });
    if (!order) throw new NotFoundException('Order not found');
    // Gift codes bought in this order (the purchaser forwards them to the recipients)
    const gifts = await this.prisma.giftCard.findMany({
      where: { orderItem: { orderId: id }, purchaserId: userId },
      select: { id: true, code: true, recipientName: true, status: true, expiresAt: true },
    });
    return { ...order, giftCards: gifts };
  }

  /** Cancels an unpaid order (and its unpaid printed cards). */
  async cancel(userId: number, id: number) {
    await this.prisma.$transaction(async (tx) => {
      const res = await tx.order.updateMany({ where: { id, userId, status: OrderStatus.PENDING }, data: { status: OrderStatus.CANCELLED } });
      if (res.count === 0) throw new ConflictException('Only a pending order can be cancelled');
      await tx.printCard.updateMany({ where: { orderItem: { orderId: id }, status: PrintStatus.AWAITING_PAYMENT }, data: { status: PrintStatus.CANCELLED } });
    });
    return this.get(userId, id);
  }

  /** Housekeeping: a payment stuck `initiated` (server crashed mid-charge) becomes `failed` so the customer can retry. */
  async failStalePayments(): Promise<number> {
    const res = await this.prisma.payment.updateMany({ where: { status: PaymentStatus.INITIATED, createdAt: { lt: new Date(Date.now() - 15 * 60_000) } }, data: { status: PaymentStatus.FAILED } });
    return res.count;
  }
}

class HttpPaymentFailed extends HttpException {
  constructor(reason?: string) {
    super(`Payment failed${reason ? `: ${reason}` : ''}. You can try again.`, 402);
  }
}
