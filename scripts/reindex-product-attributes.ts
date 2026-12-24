#!/usr/bin/env node
/**
 * Product Attribute Re-indexer
 *
 * Scans existing products in the catalogue and extracts structured attributes
 * (e.g. size, treatment, rValue, colour, fit) using the tenant's catalogue mapping
 * attribute definitions, storing the extracted fields in `attributes` on each product.
 *
 * Usage:
 *   npx tsx scripts/reindex-product-attributes.ts --tenant <tenantId> --mapping <catalog-mapping.json> [--batch-size <n>] [--dry-run]
 */

import * as fs from 'fs';
import { parseArgs } from 'node:util';
import { extractProductAttributes } from '../packages/ingestion/src';

export interface ReindexOptions {
  db?: any;
  tenantId: string;
  attributeDefinitions: NonNullable<Parameters<typeof extractProductAttributes>[1]>;
  batchSize?: number;
  dryRun?: boolean;
  log?: (msg: string) => void;
}

export interface ReindexResult {
  totalScanned: number;
  totalUpdated: number;
  extractedCounts: Record<string, number>;
}

export async function reindexProductAttributes(options: ReindexOptions): Promise<ReindexResult> {
  const log = options.log || console.log;
  const batchSize = options.batchSize ?? 500;
  const tenantId = typeof options.tenantId === 'string' ? options.tenantId.trim() : '';
  if (!tenantId) throw new Error('A tenant is required to reindex product attributes.');
  if (!Number.isSafeInteger(batchSize) || batchSize < 1) throw new Error('Expected a positive integer batch size.');
  const defs = options.attributeDefinitions;
  if (!defs || typeof defs !== 'object' || Array.isArray(defs) || !Object.keys(defs).length) throw new Error('Missing catalogMapping.attributeDefinitions.');
  for (const key of Object.keys(defs)) {
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key) || ['_id', 'tenantId', 'projectId', 'attributes', 'specs', '__proto__', 'constructor', 'prototype'].includes(key)) {
      throw new Error('Invalid or reserved product attribute name: ' + key);
    }
  }
  const dryRun = Boolean(options.dryRun);

  let db = options.db;
  let closeClient: (() => Promise<void>) | null = null;

  if (!db) {
    const uri = process.env.MONGODB_URI;
    if (!uri) {
      throw new Error('MONGODB_URI environment variable is required when db is not provided');
    }
    const { MongoClient } = await import('mongodb');
    const client = new MongoClient(uri);
    await client.connect();
    db = client.db(process.env.MONGODB_DB_NAME || 'journeyx');
    closeClient = () => client.close();
  }

  try {
    log(`Re-indexing product attributes with definitions: ${Object.keys(defs).join(', ')}...`);

    // Legacy rows can have tenantId alone. A projectId takes precedence.
    const filter = { $or: [{ projectId: tenantId }, { projectId: { $exists: false }, tenantId }] };
    const collection = db.collection('products');
    const cursor = collection.find(filter);
    let totalScanned = 0;
    let totalUpdated = 0;
    const extractedCounts: Record<string, number> = {};

    let bulkOps: any[] = [];

    while (await cursor.hasNext()) {
      const doc = await cursor.next();
      if (!doc) break;
      totalScanned++;

      const extracted = extractProductAttributes(doc, defs);
      const attrKeys = Object.keys(extracted);

      if (attrKeys.length > 0) {
        for (const k of attrKeys) {
          extractedCounts[k] = (extractedCounts[k] || 0) + 1;
        }

        const updateSet = { ...extracted, attributes: { ...doc.attributes, ...extracted } };

        if (!dryRun) {
          bulkOps.push({
            updateOne: {
              filter: { _id: doc._id, ...filter },
              update: { $set: updateSet },
            },
          });
        }
        totalUpdated++;

        if (bulkOps.length >= batchSize) {
          await collection.bulkWrite(bulkOps);
          bulkOps = [];
          log(`  Processed ${totalScanned} products (${totalUpdated} updated so far)...`);
        }
      }
    }

    if (bulkOps.length > 0) {
      await collection.bulkWrite(bulkOps);
    }

    log(`Re-index complete. Scanned: ${totalScanned}, Updated: ${totalUpdated}${dryRun ? ' (dry run)' : ''}`);
    for (const [k, count] of Object.entries(extractedCounts)) {
      log(`  - ${k}: ${count} products extracted`);
    }

    return { totalScanned, totalUpdated, extractedCounts };
  } finally {
    if (closeClient) {
      await closeClient();
    }
  }
}

if (require.main === module) {
  const { values } = parseArgs({ options: {
    tenant: { type: 'string' }, mapping: { type: 'string' },
    'batch-size': { type: 'string', default: '500' }, 'dry-run': { type: 'boolean' },
  } });
  if (!values.tenant || !values.mapping) throw new Error('Supply --tenant <id> --mapping <catalog-mapping.json>.');
  if (fs.existsSync('.env')) process.loadEnvFile?.('.env');
  const mapping = JSON.parse(fs.readFileSync(values.mapping, 'utf8'));
  reindexProductAttributes({
    tenantId: values.tenant,
    attributeDefinitions: (mapping.catalogMapping ?? mapping).attributeDefinitions,
    batchSize: Number(values['batch-size']),
    dryRun: values['dry-run'],
  }).catch((err) => {
    console.error('Reindex failed:', err);
    process.exitCode = 1;
  });
}
