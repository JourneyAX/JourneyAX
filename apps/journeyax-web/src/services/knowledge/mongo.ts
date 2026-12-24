import { Db, Collection } from 'mongodb';
import { connectToDatabase } from '@journeyax/database';
import { KnowledgeDocument } from './types';

const DB_NAME = 'journeyx';
const COLLECTION_NAME = 'documents';

export async function getDb(): Promise<Db> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI not set in environment');

  const { db } = await connectToDatabase(uri, DB_NAME);
  return db;
}

export async function getCollection(): Promise<Collection<KnowledgeDocument>> {
  const database = await getDb();
  return database.collection<KnowledgeDocument>(COLLECTION_NAME);
}

// ── Insert documents (idempotent: upsert by sourceUrl + chunkIndex) ─────
// Upsert so re-ingesting a product replaces its doc instead of creating a
// duplicate — safe to re-run against the live catalogue.
export async function insertDocuments(docs: KnowledgeDocument[]): Promise<number> {
  if (docs.length === 0) return 0;
  const col = await getCollection();
  const ops = docs.map((d: any) => ({
    updateOne: {
      // projectId in the key when present (isolation contract); legacy docs
      // without projectId keep the old key so re-ingests stay idempotent.
      filter: d.projectId
        ? { projectId: d.projectId, sourceUrl: d.sourceUrl, chunkIndex: d.chunkIndex }
        : { sourceUrl: d.sourceUrl, chunkIndex: d.chunkIndex },
      update: { $set: d },
      upsert: true,
    },
  }));
  const result = await col.bulkWrite(ops as any[]);
  return (result.upsertedCount || 0) + (result.modifiedCount || 0);
}

// ── Close connection ───────────────────────────────────────────────────
export async function closeConnection(): Promise<void> {
  console.log('MongoDB connection close requested (managed by shared client pool)');
}
