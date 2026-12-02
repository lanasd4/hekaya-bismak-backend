import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, map } from 'rxjs';

/**
 * Wraps every successful JSON response:
 *   single object / array ->  { success: true, data }
 *   paginated list        ->  { success: true, data: [...], meta: { total, page, limit, totalPages } }
 * (File downloads use @Res() and bypass this.)
 */
@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      map((result) => {
        if (result && typeof result === 'object' && 'data' in result && 'meta' in result) {
          return { success: true, ...(result as object) };
        }
        return { success: true, data: result ?? null };
      }),
    );
  }
}
