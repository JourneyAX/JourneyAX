// Business Pack mappings are also read from JSON by the offline catalogue tools.
interface AttributeRule {
  extractionPatterns?: string[];
  normalizer?: string;
  equivalenceTable?: Record<string, string[]>;
}

function comparisonKey(value: string): string {
  return value.toLowerCase().replace(/\s+/g, '');
}

export function extractProductAttributes(
  doc: Record<string, unknown> & {
    specs?: Record<string, unknown>;
    attributes?: Record<string, unknown>;
  },
  attributeDefinitions?: Record<string, AttributeRule>
): Record<string, string> {
  if (!attributeDefinitions || typeof attributeDefinitions !== 'object') return {};
  const extracted: Record<string, string> = {};
  const specText = doc.specs ? Object.entries(doc.specs).map(([k, v]) => `${k}: ${v}`).join(' ') : '';
  const fullText = [doc.title || doc.name, doc.description, doc.features, doc.category, specText].filter(Boolean).join(' ');

  for (const [attrName, def] of Object.entries(attributeDefinitions)) {
    if (!def || typeof def !== 'object' || ['__proto__', 'constructor', 'prototype'].includes(attrName)) continue;
    let matchedVal: string | undefined;

    if (doc.specs?.[attrName] != null) {
      matchedVal = String(doc.specs[attrName]).trim();
    } else if (doc.attributes?.[attrName] != null) {
      matchedVal = String(doc.attributes[attrName]).trim();
    } else if (typeof doc[attrName] === 'string') {
      matchedVal = doc[attrName].trim();
    }

    if (!matchedVal && Array.isArray(def.extractionPatterns)) {
      for (const pattern of def.extractionPatterns) {
        if (typeof pattern !== 'string' || !pattern) continue;
        try {
          const m = fullText.match(new RegExp(pattern, 'i'));
          if (m) {
            matchedVal = (m[1] || m[0]).trim();
            break;
          }
        } catch {
          // ignore regex error
        }
      }
    }

    if (matchedVal) {
      let norm = matchedVal;
      const normalizer = def.normalizer;
      if (normalizer === 'remove_spaces') {
        norm = norm.replace(/\s+/g, '');
      } else if (normalizer === 'trim_lower') {
        norm = norm.toLowerCase();
      }

      // Canonicalize to primary equivalence key if present in equivalenceTable
      const table = def.equivalenceTable;
      if (table && typeof table === 'object') {
        const normKey = comparisonKey(norm);
        for (const [canonicalKey, cluster] of Object.entries(table)) {
          if (
            comparisonKey(canonicalKey) === normKey ||
            (Array.isArray(cluster) && cluster.some(c => typeof c === 'string' && comparisonKey(c) === normKey))
          ) {
            norm = canonicalKey;
            break;
          }
        }
      }

      extracted[attrName] = norm;
    }
  }

  return extracted;
}
