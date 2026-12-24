import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { pipeline } from 'node:stream/promises';

// A supplier can republish at the same URL, and unrelated sources can both be
// named products.csv. Refresh on each run and never expose partial downloads.
export async function downloadSource(url: string, dir: string): Promise<string> {
  const source = new URL(url);
  if (!['http:', 'https:'].includes(source.protocol) || source.username || source.password) {
    throw new Error('Expected an HTTP(S) feed without inline credentials.');
  }
  const file = path.join(dir, createHash('sha256').update(source.href).digest('hex'));
  await mkdir(dir, { recursive: true });
  const res = await fetch(source.href, { signal: AbortSignal.timeout(15 * 60_000), headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok || !res.body) throw new Error('Source download failed (HTTP ' + res.status + ')');
  const temp = file + '.' + randomUUID() + '.part';
  try {
    await pipeline(Readable.fromWeb(res.body as ReadableStream<Uint8Array>), createWriteStream(temp, { flags: 'wx', mode: 0o600 }));
    await rename(temp, file);
    return file;
  } finally {
    await rm(temp, { force: true });
  }
}
