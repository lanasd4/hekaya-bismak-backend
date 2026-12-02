import { Prisma } from '@prisma/client';
import { Role } from './enums';

export interface AuthUser {
  id: number;
  email: string;
  role: Role;
  sessionId: string;
}

// Never select the password column in any API response
export const safeUserSelect = {
  id: true,
  email: true,
  name: true,
  role: true,
  phone: true,
  locale: true,
  isBanned: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

export function buildMeta(total: number, page: number, limit: number) {
  return { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
}

export type Tx = Prisma.TransactionClient;

export const TX_OPTIONS = { maxWait: 10_000, timeout: 15_000 };
