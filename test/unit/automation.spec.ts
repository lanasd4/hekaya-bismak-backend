import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { AutomationKeyGuard } from '../../project/src/automation/automation-key.guard';

const KEY = 'unit-test-automation-key-0123456789abcdef';
const context = (key?: unknown) => ({ switchToHttp: () => ({ getRequest: () => ({ headers: key === undefined ? {} : { 'x-automation-key': key } }) }) }) as never;

describe('AutomationKeyGuard', () => {
  const saved = process.env.AUTOMATION_API_KEY;
  afterEach(() => { process.env.AUTOMATION_API_KEY = saved; });
  const guard = new AutomationKeyGuard();

  it('lets the right key through', () => {
    process.env.AUTOMATION_API_KEY = KEY;
    expect(guard.canActivate(context(KEY))).toBe(true);
  });

  it('refuses a missing, wrong or non-text key', () => {
    process.env.AUTOMATION_API_KEY = KEY;
    expect(() => guard.canActivate(context())).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(context('wrong'))).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(context(['a', 'b']))).toThrow(UnauthorizedException);
  });

  it('is switched off (503) when the server has no key or a short one', () => {
    process.env.AUTOMATION_API_KEY = '';
    expect(() => guard.canActivate(context(KEY))).toThrow(ServiceUnavailableException);
    process.env.AUTOMATION_API_KEY = 'short';
    expect(() => guard.canActivate(context('short'))).toThrow(ServiceUnavailableException);
  });
});
