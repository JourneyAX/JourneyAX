/**
 * ingest-project.ts — GENERIC, per-project knowledge ingestion (B4).
 *
 * Studio HTML and WebSphere importer for projects with knowledgeSource
 * settings. The multi-source worker lives in run-ingest.ts.
 *
 *   npx tsx src/scripts/ingest-project.ts --project <projectId> [--job <id>] [--limit N]
 */
import * as dotenv from 'dotenv';
import * as path from 'path';
dotenv.config({ path: path.resolve(__dirname, '../../.env.local') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });

import { chromium } from 'playwright';
import { ObjectId } from 'mongodb';
import { connectToDatabase, closeDatabase } from '@journeyax/database';
import { indexPage } from '../services/knowledge/mongo';
import type { DocumentMetadata, DocumentType } from '../services/knowledge/types';
import { extractPage, composeContent } from '../services/knowledge/extractor';
import { iterateProducts, composeWsContent, WsConfig } from '../services/knowledge/websphere';

const PROJECT_API = process.env.PROJECT_SERVICE_URL_HTTP || process.env.PROJECT_SERVICE_URL || 'http://localhost:8082';

// ── args ────────────────────────────────────────────────────────────────────
function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const PROJECT_ID = (arg('project') || '').toLowerCase();
const JOB_ID = arg('job');
const LIMIT = arg('limit') ? Number(arg('limit')) : undefined;

if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(PROJECT_ID)) {
  console.error('Usage: ingest-project.ts --project <projectId> [--job <jobId>] [--limit N]');
  process.exit(1);
}

// ── job status reporting (journeyx.ingest_jobs) ─────────────────────────────
async function database() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI not set in environment');
  return (await connectToDatabase(uri, 'journeyx')).db;
}
async function jobUpdate(patch: Record<string, unknown>, logLine?: string) {
  if (!JOB_ID) { if (logLine) console.log(logLine); return; }
  try {
    const db = await database();
    const update: any = { $set: { ...patch, updatedAt: new Date() } };
    if (logLine) { update.$push = { log: { $each: [logLine], $slice: -200 } }; console.log(logLine); }
    await db.collection('ingest_jobs').updateOne({ _id: new ObjectId(JOB_ID), projectId: PROJECT_ID }, update);
  } catch (e) { console.warn('job update failed:', (e as Error).message); }
}

// Decode the handful of XML/HTML entities that appear in sitemap <loc> URLs.
function decodeEntities(u: string): string {
  return u.replace(/&amp;/g, '&').replace(/&#38;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

// ── URL discovery from the project's knowledgeSource ────────────────────────
// Config-driven filtering (no per-site code): a project may set
//   knowledgeSource.urlIncludes  — only crawl URLs containing this substring
//   knowledgeSource.urlExcludes  — skip URLs containing this substring
// e.g. a WebSphere store sets urlIncludes="ProductDisplay" to crawl the canonical
// product URLs and skip its broken SEO-slug URLs.
async function discoverUrls(src: any, cap: number, permitted: (url: string) => boolean): Promise<string[]> {
  const raw: string[] = [];
  for (const u of src.seedUrls ?? []) if (u?.trim()) raw.push(u.trim());
  if (src.sitemapUrl) {
    try {
      const response = await fetch(src.sitemapUrl, { redirect: 'error', signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new Error('Sitemap HTTP ' + response.status);
      const xml = await response.text();
      for (const m of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) raw.push(decodeEntities(m[1]));
    } catch (e) { await jobUpdate({}, `⚠ sitemap fetch failed: ${(e as Error).message}`); }
  }

  const inc = (src.urlIncludes || '').trim();
  const exc = (src.urlExcludes || '').trim();
  const seen = new Set<string>();     // by canonical id (productId) or full url
  const out: string[] = [];
  for (const u of raw) {
    if (!permitted(u)) continue;
    if (inc && !u.includes(inc)) continue;
    if (exc && u.includes(exc)) continue;
    // Dedupe canonical commerce URLs by their productId (same product, many categories).
    const pid = u.match(/[?&]productId=(\d+)/)?.[1];
    const key = pid || u;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(u);
    if (out.length >= cap) break;
  }
  if (out.length === 0 && src.domain) out.push(src.domain);
  return out.slice(0, cap);
}

/** Generic type classification from URL path + content, no vertical hardcoding. */
function classify(url: string, text: string): DocumentType {
  const u = url.toLowerCase();
  if (/(install|instruction|manual|how-to|assembly)/.test(u)) return 'installation';
  if (/(troubleshoot|repair|fault|leak|support|problem)/.test(u)) return 'troubleshooting';
  if (/(warranty|faq|policy|care|returns|terms)/.test(u)) return 'faq';
  if (/(inspiration|lookbook|gallery|ideas|design|collection|style)/.test(u)) return 'design';
  if (/(product|shop|item|sku|\/p\/|\/dp\/)/.test(u)) return 'product';
  if (/add to (cart|bag)|our price|rrp|$\d/i.test(text.slice(0, 4000))) return 'product';
  return 'general';
}

// ── WebSphere REST connector run (clean catalogue feed, no browser) ─────────
async function runWebsphere(src: any, cap: number): Promise<void> {
  const cfg: WsConfig = {
    base: (src.domain || '').replace(/\/$/, ''),
    storeId: String(src.storeId || ''),
    catalogId: String(src.catalogId || ''),
    categoryIds: src.categoryIds,
    currency: src.currency || 'USD',
  };
  if (!cfg.base || !cfg.storeId || !cfg.catalogId || !/^[a-zA-Z0-9_-]+$/.test(cfg.storeId) || !/^[a-zA-Z0-9_-]+$/.test(cfg.catalogId)) {
    throw new Error('websphere-rest source needs domain, storeId and catalogId in knowledgeSource.');
  }
  await jobUpdate({}, `▶ WebSphere REST feed: store ${cfg.storeId}, catalog ${cfg.catalogId} (cap ${cap})`);

  let processed = 0, chunksTotal = 0, failed = 0;
  const db = await database();
  for await (const p of iterateProducts(cfg, cap, (m) => { void jobUpdate({}, `… ${m}`); })) {
    try {
      const content = composeWsContent(p);
      const metadata: DocumentMetadata = {
        type: 'product', brand: PROJECT_ID, url: p.url,
        ...(p.sku ? { sku: p.sku } : {}),
        ...(p.price != null ? { price: p.price } : {}),
        currency: p.currency,
        ...(p.category ? { category: p.category } : {}),
        ...(p.images.length ? { images: p.images } : {}),
        ...(p.longDescription ? { description: p.longDescription } : {}),
        ...(p.shortDescription ? { shortDescription: p.shortDescription } : {}),
        ...(p.options && Object.keys(p.options).length ? { options: p.options } : {}),
        ...(p.specs && Object.keys(p.specs).length ? { specs: p.specs } : {}),
        ...(p.variants && p.variants.length
          ? { variants: p.variants.filter((v) => v.sku).map((v) => ({ sku: v.sku as string, finish: v.attrs?.['Color'] })) }
          : {}),
        ...(p.documents && p.documents.length ? { documents: p.documents } : {}),
      };
      const count = await indexPage(db, PROJECT_ID, p.url, p.title, content, metadata);
      if (!count) continue;
      processed++; chunksTotal += count;
      await jobUpdate(
        { 'progress.processed': processed, 'progress.chunks': chunksTotal },
        `✓ [${processed}] ${p.sku || p.productId} · ${p.images.length}img ${p.price != null ? '$' + p.price : ''} · ${p.title.slice(0, 60)}`,
      );
    } catch (e) {
      failed++;
      await jobUpdate({}, `✗ ${p.productId}: ${(e as Error).message}`);
    }
  }
  if (!processed) throw new Error('No products were indexed. Check the source and job log.');
  await jobUpdate(
    { status: 'completed', finishedAt: new Date(), 'progress.failed': failed, 'progress.processed': processed, 'progress.chunks': chunksTotal },
    `■ done (WebSphere REST) — ${processed} product(s), ${chunksTotal} chunk(s). Docs tagged projectId="${PROJECT_ID}".`,
  );
}

async function main() {
  await jobUpdate({ status: 'running', startedAt: new Date() }, `▶ ingest starting for project "${PROJECT_ID}"`);

  // 1) Load the project's knowledgeSource config (the whole point: config, not code)
  const res = await fetch(`${PROJECT_API}/api/v1/projects/${encodeURIComponent(PROJECT_ID)}`, { headers: { 'X-Tenant-ID': PROJECT_ID, 'X-Internal-Key': process.env.INTERNAL_API_KEY || '' } });
  if (!res.ok) throw new Error(`project "${PROJECT_ID}" not found (HTTP ${res.status})`);
  const project = await res.json();
  if (project.projectId !== PROJECT_ID) throw new Error('Unexpected ingestion project.');
  const config = project.knowledgeSource || {};
  const src = config.type === 'websphere-rest' ? config : {
    ...config,
    seedUrls: [...(config.seedUrls ?? []), ...(config.sources ?? [])
      .filter((s: { type: string; enabled?: boolean; url?: string }) => s.type === 'html' && s.enabled !== false && s.url)
      .map((s: { url: string }) => s.url)],
  };
  // Studio can edit URLs. Only operator-approved origins may receive crawler traffic.
  const trusted = new Set((process.env.INGEST_PAGE_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean));
  const permitted = (value: string) => {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password && trusted.has(url.origin);
    } catch { return false; }
  };
  const targets = [src.domain, src.sitemapUrl, ...(src.seedUrls || [])].filter(Boolean);
  if (targets.some((url: string) => !permitted(url))) throw new Error('Add each approved HTTPS origin to INGEST_PAGE_ORIGINS before crawling.');
  if (!trusted.size) throw new Error('Set INGEST_PAGE_ORIGINS before running the page importer.');
  const requested = Number(src.maxPages ?? 50);
  const cap = Math.min(LIMIT ?? requested, requested);
  if (!Number.isSafeInteger(cap) || cap < 1 || cap > 2000) throw new Error('Invalid page limit.');

  // ── Connector strategy: WebSphere REST feed (clean catalogue incl. SKUs) ──
  if (src.type === 'websphere-rest') {
    await runWebsphere(src, cap);
    return;
  }

  if (!src.domain && !(src.seedUrls?.length) && !src.sitemapUrl) {
    throw new Error('knowledgeSource is not configured for this project — set domain/seedUrls/sitemapUrl in the back office Knowledge tab.');
  }
  const urls = await discoverUrls(src, cap, permitted);
  await jobUpdate({ 'progress.discovered': urls.length }, `☰ ${urls.length} URL(s) to ingest (cap ${cap})`);

  // 2) Crawl generically with Playwright (handles JS-rendered sites)
  const db = await database();
  if (!urls.length) throw new Error('No pages matched the configured source.');
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ serviceWorkers: 'block' });
  await page.context().route('**/*', route => permitted(route.request().url()) ? route.continue() : route.abort());
  // tsx/esbuild wraps functions with a `__name` helper that doesn't exist in the
  // browser context — shim it in every page world so page.evaluate() works.
  await page.addInitScript(() => { (globalThis as any).__name = (fn: unknown) => fn; });
  // Warm the session first — some commerce platforms (e.g. WebSphere) only render
  // product pages once a session cookie exists.
  const warmOrigin = src.domain || (src.sitemapUrl ? new URL(src.sitemapUrl).origin : undefined);
  if (warmOrigin) {
    try { await page.goto(warmOrigin, { waitUntil: 'domcontentloaded', timeout: 30000 }); await page.waitForTimeout(1500); }
    catch { /* non-fatal */ }
  }
  let processed = 0, chunksTotal = 0, failed = 0;

  try {
    for (const url of urls) {
      try {
        const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
        if (!response?.ok() || !permitted(page.url())) throw new Error('Could not load an approved page.');
        await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {}); // best-effort settle
        await page.waitForTimeout(2500); // let client-side rendering finish

        // Rich, generic PDP extraction (schema.org/OG/DOM heuristics) — captures
        // images, price, variants, specs, docs/PDFs, reviews, availability, etc.
        const x = await extractPage(page, url);
        const title = x.title || url;
        if ((x.bodyText || '').trim().length < 100 && !x.isProduct) {
          await jobUpdate({}, `— skipped (thin content): ${url}`);
          continue;
        }

        // URL/content type, but let a JSON-LD Product override to 'product'.
        const type: DocumentType = x.isProduct && x.price != null ? 'product' : classify(url, x.bodyText);
        const content = composeContent(x);

        // Full structured metadata — only set fields the page actually exposed.
        const metadata: DocumentMetadata = {
          type, brand: PROJECT_ID, url,
          ...(x.sku ? { sku: x.sku } : {}),
          ...(x.price != null ? { price: x.price } : {}),
          ...(x.priceMin != null ? { priceMin: x.priceMin } : {}),
          ...(x.priceMax != null ? { priceMax: x.priceMax } : {}),
          ...(x.currency ? { currency: x.currency } : {}),
          ...(x.category ? { category: x.category } : {}),
          ...(x.availability ? { availability: x.availability } : {}),
          ...(x.images.length ? { images: x.images.slice(0, 20) } : {}),
          ...(Object.keys(x.options).length ? { options: x.options } : {}),
          ...(x.variants.length ? { variants: x.variants } : {}),
          ...(Object.keys(x.specs).length ? { specs: x.specs } : {}),
          ...(x.documents.length ? { documents: x.documents } : {}),
          ...(x.description ? { description: x.description } : {}),
          ...(x.shortDescription ? { shortDescription: x.shortDescription } : {}),
          ...(x.rating != null ? { rating: x.rating } : {}),
          ...(x.reviewCount != null ? { reviewCount: x.reviewCount } : {}),
        };

        const count = await indexPage(db, PROJECT_ID, url, title, content, metadata);
        if (!count) { await jobUpdate({}, `— skipped (no chunks): ${url}`); continue; }
        processed++; chunksTotal += count;
        const badges = [
          x.images.length ? `${x.images.length}img` : '',
          x.price != null ? `$${x.price}` : '',
          Object.keys(x.specs).length ? `${Object.keys(x.specs).length}spec` : '',
          x.documents.length ? `${x.documents.length}doc` : '',
        ].filter(Boolean).join(' ');
        await jobUpdate(
          { 'progress.processed': processed, 'progress.chunks': chunksTotal },
          `✓ [${processed}/${urls.length}] ${type} · ${count}chunk ${badges} · ${title.slice(0, 60)}`,
        );
      } catch (e) {
        failed++;
        await jobUpdate({ 'progress.failed': failed }, `✗ ${url}: ${(e as Error).message}`);
      }
    }
  } finally {
    await browser.close();
  }

  if (!processed) throw new Error('No pages were indexed. Check the source and job log.');
  await jobUpdate(
    { status: 'completed', finishedAt: new Date(), 'progress.failed': failed },
    `■ done — ${processed} page(s), ${chunksTotal} chunk(s), ${failed} failed. Docs tagged projectId="${PROJECT_ID}".`,
  );
}

main()
  .catch(async (e) => {
    await jobUpdate({ status: 'failed', error: e.message, finishedAt: new Date() }, `✖ failed: ${e.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
