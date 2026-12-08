import { CanActivate, ExecutionContext, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'crypto';

/**
 * Authenticates the automation (n8n) with a static service key in the `x-automation-key` header.
 *
 * Why not a normal login: a refresh token is single-use, so several workflows refreshing at the same moment would look
 * like a stolen token and end every session. A service key has no session, can be rotated by changing the environment
 * variable, and only opens the /automation routes.
 */
@Injectable()
export class AutomationKeyGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const expected = process.env.AUTOMATION_API_KEY;
    if (!expected || expected.length < 32) throw new ServiceUnavailableException('Automation is not configured on this server');
    const given = ctx.switchToHttp().getRequest().headers['x-automation-key'];
    if (typeof given !== 'string') throw new UnauthorizedException('Missing x-automation-key');
    // compare fixed-length digests in constant time
    const a = createHash('sha256').update(given).digest();
    const b = createHash('sha256').update(expected).digest();
    if (!timingSafeEqual(a, b)) throw new UnauthorizedException('Invalid automation key');
    return true;
  }
}
