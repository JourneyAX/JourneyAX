import type { StateMap } from '../model';

/**
 * A state map is the only conversion the dictionary allows between a system's status words and the words of a fact. A word the table
 * does not list is never passed through and never guessed: the fact is not available. Notes never carry the word itself, because a
 * status is text from a vendor.
 */

export type StateMapConversion =
  | { ok: true; to: string; lossy: boolean }
  | { ok: false; note: string };

export function applyStateMap(map: StateMap, raw: unknown): StateMapConversion {
  if (typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'boolean') {
    return { ok: false, note: `The source did not give a status word, so state map '${map.id}' cannot convert it.` };
  }
  const word = String(raw);
  const targets = new Set(map.table.filter((row) => row.from === word).map((row) => row.to));
  if (targets.size === 0) return { ok: false, note: `The source gave a status that state map '${map.id}' does not list.` };
  if (targets.size > 1) return { ok: false, note: `State map '${map.id}' lists the status the source gave with more than one result.` };
  const [to] = targets;
  return { ok: true, to, lossy: map.lossy };
}

/** The maps by id. An id declared twice is left out, so a binding that names it finds no map and its fact is not available. */
export function indexStateMaps(maps: readonly StateMap[]): ReadonlyMap<string, StateMap> {
  const found = new Map<string, StateMap>();
  const repeated = new Set<string>();
  for (const map of maps) {
    if (found.has(map.id) || repeated.has(map.id)) {
      found.delete(map.id);
      repeated.add(map.id);
      continue;
    }
    found.set(map.id, map);
  }
  return found;
}
