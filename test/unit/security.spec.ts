import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { SessionsService } from '../../project/src/auth/sessions.service';
import { RolesGuard } from '../../project/src/common/guards/roles.guard';
import { AccountService } from '../../project/src/users/account.service';

const context = (role?: string) =>
  ({ getHandler: () => null, getClass: () => null, switchToHttp: () => ({ getRequest: () => ({ user: role ? { role } : undefined }) }) }) as never;

describe('RolesGuard', () => {
  const guard = (roles?: string[]) => new RolesGuard({ getAllAndOverride: () => roles } as never);

  it('lets any signed-in user through when no role is required', () => {
    expect(guard(undefined).canActivate(context('parent'))).toBe(true);
  });

  it('allows a listed role and blocks the others', () => {
    expect(guard(['admin']).canActivate(context('admin'))).toBe(true);
    expect(() => guard(['admin']).canActivate(context('parent'))).toThrow(ForbiddenException);
    expect(() => guard(['admin']).canActivate(context())).toThrow(ForbiddenException);
  });
});

describe('refresh token reuse', () => {
  it('revokes every session when an old token is replayed', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 2 });
    const session = { id: 'x', userId: 7, tokenHash: 'hash-of-the-current-secret', expiresAt: new Date(Date.now() + 60_000), revokedAt: null, user: { id: 7, role: 'parent', isBanned: false } };
    const service = new SessionsService({ session: { findUnique: async () => session, updateMany } } as never, {} as never);

    await expect(service.refresh('11111111-1111-1111-1111-111111111111.old-secret', {} as never)).rejects.toThrow(UnauthorizedException);
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 7, revokedAt: null } }));
  });
});

describe('account deletion', () => {
  it('does nothing when the password is wrong', async () => {
    const transaction = jest.fn();
    const passwordHash = await bcrypt.hash('right-password', 4);
    const service = new AccountService({ user: { findUniqueOrThrow: async () => ({ passwordHash, avatarPath: null }) }, $transaction: transaction } as never);

    await expect(service.erase(1, 'wrong-password')).rejects.toThrow(ForbiddenException);
    expect(transaction).not.toHaveBeenCalled();
  });
});
