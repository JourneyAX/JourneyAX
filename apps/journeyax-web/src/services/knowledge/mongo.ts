import type { Db } from 'mongodb';
import type { DocumentMetadata } from './types';
import { chunkContent } from './chunker';
import { embedTexts } from './embedder';

// HTML and WebSphere share the same retrieval keys and chunk ordering.
export async function indexPage(db: Db, projectId: string, sourceUrl: string, title: string, content: string, metadata: DocumentMetadata): Promise<number> {
  if (!projectId || metadata.brand !== projectId) throw new Error('Document project mismatch');
  const chunks = chunkContent(content, title, metadata.type);
  if (!chunks.length) return 0;
  const embeddings = await embedTexts(chunks);
  const now = new Date();
  await db.collection('documents').bulkWrite(chunks.map((chunk, chunkIndex) => ({
    updateOne: {
      filter: { projectId, sourceUrl, chunkIndex },
      update: { $set: {
        projectId, brand: projectId, sourceUrl, title, content, chunk, chunkIndex, metadata,
        embedding: embeddings[chunkIndex], crawledAt: now, updatedAt: now,
      } },
      upsert: true,
    },
  })));
  return chunks.length;
}
