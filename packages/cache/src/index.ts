/**
 * Project-scoped read cache for Product Service and Studio. REDIS_URL enables
 * a shared cache. Without it, each process has a bounded in-memory cache.
 */
interface CacheOptions {
  /** Seconds to keep the value. Clamped to a week — see MAX_TTL_SECONDS. */
  ttlSeconds?: number;
  /** Skip the cache and recompute (used by an explicit Refresh). */
  force?: boolean;
}

/** A week. Nothing here is worth serving staler than the demo cycle it supports. */
export const MAX_TTL_SECONDS = 7 * 24 * 60 * 60;
const DEFAULT_TTL_SECONDS = 300;

interface Entry {
  value: string;
  expiresAt: number;
}

/** Ceiling on the in-process store so a long-lived server cannot grow forever. */
const MEMORY_MAX_ENTRIES = 2000;

const memory = new Map<string, Entry>();

interface Flight {
  key: string;
  result: Promise<unknown>;
  write?: Promise<unknown>;
  invalidated?: boolean;
}

const inFlight = new Map<string, Flight>();
const active = new Set<Flight>();

// One initialization per process. Retain the client so ioredis can reconnect.
type RedisClient = import('ioredis').default;
let redisClient: Promise<RedisClient | null> | undefined;

function redis(): Promise<RedisClient | null> {
  return redisClient ??= openRedis();
}

async function openRedis(): Promise<RedisClient | null> {
  const url = process.env.REDIS_URL;
  if (!url) return null;

  try {
    const { default: Redis } = await import('ioredis');
    const client = new Redis(url, {
      maxRetriesPerRequest: 1,
      lazyConnect: true,
      enableOfflineQueue: false,
      connectTimeout: 2000,
      commandTimeout: 2000,
    });
    client.on('error', () => undefined);
    await client.connect().catch(() => undefined);
    return client;
  } catch {
    return null;
  }
}

function projectPrefix(projectId: string): string {
  return `jax:${encodeURIComponent(projectId.toLowerCase())}:`;
}

/** Key components are escaped so their delimiters stay reserved. */
export function cacheKey(projectId: string, name: string, params?: Record<string, unknown>): string {
  const suffix = params
    ? ':' + Object.keys(params).sort().map(key => `${encodeURIComponent(key)}=${encodeURIComponent(String(params[key] ?? ''))}`).join('&')
    : '';
  return projectPrefix(projectId || 'unknown') + encodeURIComponent(name) + suffix;
}

function readMemory(key: string): string | null {
  const hit = memory.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    memory.delete(key);
    return null;
  }
  return hit.value;
}

function writeMemory(key: string, value: string, ttlSeconds: number): void {
  if (memory.size >= MEMORY_MAX_ENTRIES && !memory.has(key)) {
    // Oldest insertion first — good enough for a bounded set of console keys.
    const oldest = memory.keys().next().value;
    if (oldest) memory.delete(oldest);
  }
  memory.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
}

/**
 * Return the cached value for `key`, or compute it with `fn` and cache that.
 *
 * Ordinary misses share a load per key. An explicit refresh can replace it.
 * A cache failure is never fatal: on any error the value is simply computed.
 */
export async function getOrSet<T>(
  key: string,
  fn: () => Promise<T>,
  opts: CacheOptions = {},
): Promise<T> {
  const requestedTtl = opts.ttlSeconds ?? DEFAULT_TTL_SECONDS;
  const ttl = Number.isFinite(requestedTtl)
    ? Math.min(Math.max(1, Math.trunc(requestedTtl)), MAX_TTL_SECONDS)
    : DEFAULT_TTL_SECONDS;

  if (!opts.force) {
    try {
      const client = await redis();
      const raw = client ? await client.get(key) : readMemory(key);
      if (raw != null) return JSON.parse(raw) as T;
    } catch {
      // The source remains available when the cache is unavailable.
    }
    const pending = inFlight.get(key);
    if (pending) return pending.result as Promise<T>;
  }

  const value = Promise.resolve().then(fn);
  const flight: Flight = { key, result: value };
  const result = value.then(async data => {
    try {
      const client = await redis();
      // Invalidation or a newer refresh owns this key now.
      if (flight.invalidated || inFlight.get(key) !== flight) return data;
      const raw = JSON.stringify(data);
      if (raw === undefined) return data;
      if (client) {
        flight.write = client.set(key, raw, 'EX', ttl);
        await flight.write;
      } else {
        writeMemory(key, raw, ttl);
      }
    } catch {
      // The computed result still goes back to the caller.
    }
    return data;
  });
  flight.result = result;
  inFlight.set(key, flight);
  active.add(flight);
  try {
    return await result;
  } finally {
    if (inFlight.get(key) === flight) inFlight.delete(key);
    active.delete(flight);
  }
}

/** Drop the project's cached values and prevent current loads from restoring them in this process. */
export async function invalidateProject(projectId: string): Promise<void> {
  if (!projectId) return;
  const prefix = projectPrefix(projectId);
  for (const key of memory.keys()) if (key.startsWith(prefix)) memory.delete(key);

  const writes: Promise<unknown>[] = [];
  for (const flight of active) {
    if (!flight.key.startsWith(prefix)) continue;
    flight.invalidated = true;
    if (inFlight.get(flight.key) === flight) inFlight.delete(flight.key);
    if (flight.write) writes.push(flight.write);
  }
  await Promise.allSettled(writes);

  try {
    const client = await redis();
    if (!client) return;
    let cursor = '0';
    do {
      const [next, keys] = await client.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 200);
      cursor = next;
      if (keys.length) await client.del(...keys);
    } while (cursor !== '0');
  } catch {
    // Expiration bounds how long remote entries can outlive an unavailable cache.
  }
}
