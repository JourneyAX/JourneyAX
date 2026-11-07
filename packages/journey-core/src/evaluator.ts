import type { FactsMap, FactEntry } from './types';

/**
 * Evaluates whether a fact entry satisfies a success condition.
 * Rules:
 * - A missing, null, undefined, or empty string/array does NOT satisfy.
 * - A boolean value of `false` does NOT satisfy a success requirement merely because the field exists.
 * - Objects with `verified: false`, `found: false`, `success: false`, or `inStock: false` do NOT satisfy.
 * - Objects with `resultCount: 0` or empty results array do NOT satisfy.
 */
function isFactSatisfied(entry: FactEntry | undefined): boolean {
  if (!entry) return false;
  const v = entry.value;
  if (v === null || v === undefined) return false;
  if (v === false) return false;
  if (typeof v === 'string' && v.trim() === '') return false;
  if (Array.isArray(v) && v.length === 0) return false;

  if (typeof v === 'object' && !Array.isArray(v)) {
    if (v.verified === false) return false;
    if (v.found === false) return false;
    if (v.success === false) return false;
    if (v.inStock === false) return false;
    if (typeof v.resultCount === 'number' && v.resultCount === 0) {
      if (Array.isArray(v.results) && v.results.length === 0) return false;
      if (Array.isArray(v.documents) && v.documents.length === 0) return false;
    }
  }

  return true;
}

/**
 * Checks whether all specified fact keys are present with a valid (non-null, non-undefined, non-empty, truthy) value.
 */
export function areAllFactsPresent(facts: FactsMap, requiredKeys: string[]): boolean {
  if (!requiredKeys || requiredKeys.length === 0) return true;
  return requiredKeys.every((key) => isFactSatisfied(facts[key]));
}
