import { Prisma } from '@prisma/client';

/**
 * Money is NEVER a JS float. Columns are DECIMAL(14,2) and all arithmetic is done with
 * Prisma.Decimal (decimal.js), so 0.1 + 0.2 is exactly 0.3.
 */
export type Money = Prisma.Decimal;

export const money = (v: number | string | Prisma.Decimal): Money =>
  new Prisma.Decimal(typeof v === 'number' ? v.toFixed(2) : v);

export const ZERO: Money = new Prisma.Decimal(0);

export const DEFAULT_CURRENCY = () => process.env.CURRENCY ?? 'USD';
