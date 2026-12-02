import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export interface ClientMeta {
  ip: string | null;
  userAgent: string | null;
}

/** IP (real client IP thanks to `trust proxy`) and User-Agent of the request. */
export const Client = createParamDecorator((_data: unknown, ctx: ExecutionContext): ClientMeta => {
  const req = ctx.switchToHttp().getRequest();
  return {
    ip: req.ip ?? null,
    userAgent: (req.headers['user-agent'] as string | undefined)?.slice(0, 300) ?? null,
  };
});
