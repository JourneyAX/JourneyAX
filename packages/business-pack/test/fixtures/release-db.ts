/** A fresh set of release and pointer collections for each publication or rollback check. */
export function createMockDb(seed: { releases?: any[]; pointers?: any[] } = {}) {
  const releases: any[] = [...(seed.releases ?? [])];
  const pointers: any[] = [...(seed.pointers ?? [])];
  const match = (doc: any, q: any) => Object.entries(q).every(([k, v]) => doc[k] === v);
  const db: any = {
    collection: (name: string) => {
      if (name === 'business_pack_releases') {
        return {
          findOne: async (q: any) => releases.find((r) => match(r, q)) || null,
          insertOne: async (doc: any) => {
            releases.push(doc);
            return { acknowledged: true };
          },
        };
      }
      if (name === 'business_pack_pointers') {
        return {
          findOne: async (q: any) => pointers.find((p) => match(p, q)) || null,
          updateOne: async (q: any, u: any) => {
            const idx = pointers.findIndex((p) => match(p, q));
            if (idx >= 0) pointers[idx] = { ...pointers[idx], ...u.$set };
            return { matchedCount: idx >= 0 ? 1 : 0, modifiedCount: idx >= 0 ? 1 : 0 };
          },
          insertOne: async (doc: any) => {
            pointers.push(doc);
            return { acknowledged: true };
          },
        };
      }
      if (name === 'outbox_events' || name === 'tenant_cutovers') {
        return {
          insertOne: async () => ({ acknowledged: true }),
          updateOne: async () => ({ acknowledged: true }),
          findOne: async () => null,
        };
      }
      throw new Error(`Unexpected collection in mock: ${name}`);
    },
  };
  return { db, releases, pointers };
}
