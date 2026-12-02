import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

export type CacheGroup =
  | 'categories'
  | 'interests'
  | 'templates' // published template catalogue
  | 'narrators'
  | 'music'
  | 'plans'
  | 'artStyles'
  | 'samples'
  | 'stats';

/**
 * Same contract as the Sanad Youth AppCache (wrap + group invalidation), but backed by Redis
 * so it is shared by every server instance.
 *
 * Invalidation is O(1): every group has a version number, and the version is part of each key.
 * Bumping the version makes all old keys unreachable (they simply expire by TTL). A loader that
 * was running during the invalidation can only write under the OLD version, so it can never
 * resurrect stale data.
 *
 * If Redis is down the cache is bypassed (requests go straight to the database).
 */
@Injectable()
export class AppCache implements OnModuleDestroy {
  private readonly logger = new Logger(AppCache.name);
  private readonly redis: Redis;
  private readonly inflight = new Map<string, Promise<unknown>>();

  constructor() {
    this.redis = new Redis({
      host: process.env.REDIS_HOST ?? 'localhost',
      port: Number(process.env.REDIS_PORT ?? 6379),
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    });
    this.redis.on('error', (e) => this.logger.warn(`Redis cache error: ${e.message}`));
  }

  async onModuleDestroy() {
    this.redis.disconnect();
  }

  async wrap<T>(group: CacheGroup, key: string, loader: () => Promise<T>, ttlSeconds = 300): Promise<T> {
    let fullKey: string;
    try {
      const version = (await this.redis.get(`cache:ver:${group}`)) ?? '0';
      fullKey = `cache:${group}:${version}:${key}`;
      const hit = await this.redis.get(fullKey);
      if (hit !== null) return JSON.parse(hit) as T;
    } catch {
      return loader(); // cache outage must never break the API
    }

    // Single-flight: concurrent misses of the same key share one database query (cache stampede)
    const pending = this.inflight.get(fullKey) as Promise<T> | undefined;
    if (pending) return pending;

    const run = (async () => {
      const value = await loader();
      try {
        if (value !== undefined) await this.redis.set(fullKey, JSON.stringify(value), 'EX', ttlSeconds);
      } catch {
        /* ignore */
      }
      return value;
    })().finally(() => this.inflight.delete(fullKey));

    this.inflight.set(fullKey, run);
    return run;
  }

  async invalidate(...groups: CacheGroup[]): Promise<void> {
    try {
      await Promise.all(groups.map((g) => this.redis.incr(`cache:ver:${g}`)));
    } catch (e) {
      this.logger.warn(`Cache invalidation failed: ${(e as Error).message}`);
    }
  }
}
