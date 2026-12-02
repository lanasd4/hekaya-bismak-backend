import { Injectable } from '@nestjs/common';

export interface ChargeResult {
  ok: boolean;
  providerRef?: string;
  failureReason?: string;
}

/**
 * Payment gateway abstraction. The project ships ONE implementation, a sandbox that always succeeds, so the whole
 * flow can be demonstrated without a merchant account. To go live, implement `charge` against a real gateway
 * (Stripe, Tap, HyperPay ...), keep `idempotencyKey` as the gateway's idempotency header, and confirm payments
 * through the signed webhook (POST /payments/webhook).
 */
export abstract class PaymentProvider {
  abstract readonly name: string;
  abstract charge(input: { amount: string; currency: string; idempotencyKey: string; simulateFailure?: boolean }): Promise<ChargeResult>;
}

@Injectable()
export class SandboxPaymentProvider extends PaymentProvider {
  readonly name = 'sandbox';

  async charge(input: { amount: string; currency: string; idempotencyKey: string; simulateFailure?: boolean }): Promise<ChargeResult> {
    // Failure simulation exists only outside production (to test the "card declined" path)
    if (input.simulateFailure && process.env.NODE_ENV !== 'production') return { ok: false, failureReason: 'card_declined' };
    return { ok: true, providerRef: `sbx_${input.idempotencyKey}` };
  }
}
