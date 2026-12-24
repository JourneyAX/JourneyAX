import { resolve } from 'path';
import { config as dotenv } from 'dotenv';
// Next only auto-loads .env from the app dir; service URLs and the internal key
// live in the monorepo root .env (same pattern as lib/mongo-server.ts).
dotenv({ path: resolve(process.cwd(), '../../.env') });

import { NextResponse } from 'next/server';
import { requireAuth, tenantAllowed } from '../../../../lib/require-auth';
import { invalidateProject } from '@journeyax/cache';

const GATEWAY_URL = () => process.env.GATEWAY_URL || 'http://localhost:3010';
const PRODUCT_API = () => process.env.PRODUCT_SERVICE_URL || 'http://localhost:8083';

// Fall back to the configured service only when the gateway is unavailable.
async function callService(path: string, init: RequestInit, token: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  headers['Authorization'] = `Bearer ${token}`;
  try {
    const viaGateway = await fetch(`${GATEWAY_URL()}${path}`, { ...init, headers });
    if (init.method === 'POST' || ![404, 502, 503].includes(viaGateway.status)) return viaGateway;
  } catch {
    // A lost response does not prove the job was never queued.
    if (init.method === 'POST') return NextResponse.json({ ok: false, error: 'Check the latest job before retrying.' }, { status: 503 });
  }
  const key = process.env.INTERNAL_API_KEY;
  if (key) headers['X-Internal-Key'] = key;
  return fetch(`${PRODUCT_API()}${path}`, { ...init, headers });
}

export async function POST(req: Request) {
  const auth = await requireAuth(req, 'knowledge.ingest');
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.message }, { status: auth.status });

  let body: { projectId?: string; only?: string[]; worker?: string; limit?: number };
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: 'Bad request.' }, { status: 400 }); }
  const projectId = typeof body?.projectId === 'string' ? body.projectId.toLowerCase() : '';
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(projectId)) return NextResponse.json({ ok: false, error: 'projectId required' }, { status: 400 });
  if (!tenantAllowed(auth.identity, projectId)) {
    return NextResponse.json({ ok: false, error: 'Not authorised for this project.' }, { status: 403 });
  }

  const res = await callService(
    `/api/v1/${encodeURIComponent(projectId)}/products/ingest`,
    { method: 'POST', body: JSON.stringify({ only: body.only, worker: body.worker, limit: body.limit }) },
    auth.token,
  );
  if (!res.headers.get('content-type')?.includes('application/json')) {
    return NextResponse.json({ ok: false, error: 'Unexpected ingestion response. Check job status before retrying.' }, { status: 502 });
  }
  return NextResponse.json(await res.json(), { status: res.status });
}

const settledJobs = new Set<string>();

export async function GET(req: Request) {
  const auth = await requireAuth(req, 'knowledge.ingest');
  if (!auth.ok) return NextResponse.json({ found: false, error: auth.message }, { status: auth.status });

  const url = new URL(req.url);
  const projectId = (url.searchParams.get('projectId') || '').toLowerCase();
  const jobId = url.searchParams.get('jobId') || 'latest';
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(projectId)) return NextResponse.json({ found: false }, { status: 400 });
  if (jobId !== 'latest' && !/^[a-f0-9]{24}$/i.test(jobId)) return NextResponse.json({ found: false }, { status: 400 });
  if (!tenantAllowed(auth.identity, projectId)) return NextResponse.json({ found: false }, { status: 403 });

  const res = await callService(
    `/api/v1/${encodeURIComponent(projectId)}/products/ingest/${encodeURIComponent(jobId)}`,
    { method: 'GET', cache: 'no-store' },
    auth.token,
  );
  if (!res.ok) return NextResponse.json({ found: false }, { status: res.status });
  const data = await res.json();
  if (data.status === 'completed' && data.jobId && !settledJobs.has(data.jobId)) {
    await invalidateProject(projectId);
    if (settledJobs.size >= 500) settledJobs.clear();
    settledJobs.add(data.jobId);
  }
  return NextResponse.json(data, { headers: { 'Cache-Control': 'private, no-store' } });
}
