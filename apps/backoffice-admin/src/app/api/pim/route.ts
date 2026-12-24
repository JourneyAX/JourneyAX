import { NextResponse } from 'next/server';
import { connectToDatabase } from '@journeyax/database';
import { requireAuth, scopeTenant } from '../../../lib/require-auth';
import { states, transition, type Product } from '../../../lib/pim';

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
async function catalogue(req: Request) {
  const { searchParams } = new URL(req.url);
  const auth = await requireAuth(req, 'pim.read');
  if (!auth.ok) return fail(auth.message, auth.status);
  const tenantId = scopeTenant(auth.identity, searchParams.get('projectId'));
  if (
    !tenantId ||
    tenantId !== process.env.RUNTIME_TENANT_ID ||
    process.env.COMMERCE_ENVIRONMENT !== 'dev' ||
    !process.env.MONGODB_URI
  )
    return fail('No DEV product workspace for this project', 403);
  const { db } = await connectToDatabase(process.env.MONGODB_URI, process.env.MONGODB_DB_NAME);
  const scope = { tenantId, environmentId: 'dev' };
  return {
    rows: db.collection<Product & typeof scope>('jax_pim_products'),
    scope,
    identity: auth.identity,
    searchParams,
  };
}
export async function GET(req: Request) {
  const session = await catalogue(req);
  if (session instanceof Response) return session;
  const { scope, rows, identity, searchParams } = session;
  const state = searchParams.get('state');
  const after = searchParams.get('after');
  if (after && !/^[a-zA-Z0-9_.-]{1,64}$/.test(after)) return fail('Invalid cursor', 400);
  const q = (searchParams.get('q') || '').trim().slice(0, 80);
  const filter = {
    ...scope,
    ...(states.some((s) => s === state) ? { status: state as Product['status'] } : {}),
    ...(after ? { sku: { $gt: after } } : {}),
    ...(q
      ? {
          $or: ['sku', 'material', 'name', 'category'].map((k) => ({
            [k]: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' },
          })),
        }
      : {}),
  };
  const [items, counts] = await Promise.all([
    rows
      .find(filter, { projection: { _id: 0 } })
      .sort({ sku: 1 })
      .limit(31)
      .toArray(),
    rows.aggregate([{ $match: scope }, { $group: { _id: '$status', count: { $sum: 1 } } }]).toArray(),
  ]);
  return NextResponse.json(
    {
      items: items.slice(0, 30),
      more: items.length > 30,
      counts: Object.fromEntries(counts.map((c) => [c._id, c.count])),
      actor: identity.email,
      edit: identity.permissions.includes('pim.edit'),
      review: identity.permissions.includes('pim.approve'),
    },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}
export async function POST(req: Request) {
  if (
    !req.headers.get('content-type')?.startsWith('application/json') ||
    req.headers.get('sec-fetch-site') === 'cross-site'
  )
    return fail('Invalid request', 403);
  const session = await catalogue(req);
  if (session instanceof Response) return session;
  const { scope, rows, identity } = session;
  const data = await req.json().catch(() => null);
  if (
    !data ||
    typeof data.sku !== 'string' ||
    !Number.isSafeInteger(data.revision) ||
    typeof data.action !== 'string'
  )
    return fail('Invalid product', 400);
  const review = ['approve', 'return'].includes(data.action);
  if (!identity.email || !identity.permissions.includes(review ? 'pim.approve' : 'pim.edit'))
    return fail('Insufficient permissions', 403);
  const filter = { ...scope, sku: data.sku, revision: data.revision };
  const row = await rows.findOne(filter);
  if (!row) return fail('Product changed. Refresh and review.', 409);
  const actor = identity.email.trim().toLowerCase();
  let patch;
  try {
    patch = transition(row, actor, data.action, data.copy, data.reason, review);
  } catch {
    return fail('Complete all fields and request an independent review. Returns need a reason.', 422);
  }
  const result = await rows.updateOne(filter, {
    $set: patch,
    $inc: { revision: 1 },
    $push: { history: { actor, at: new Date().toISOString(), action: data.action } },
  });
  return result.matchedCount === 1
    ? NextResponse.json({ ok: true })
    : fail('Product changed. Refresh and review.', 409);
}
