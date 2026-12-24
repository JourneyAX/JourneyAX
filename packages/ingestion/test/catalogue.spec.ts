import test from 'node:test';
import assert from 'node:assert/strict';
import { extractProductAttributes } from '../src';
import { reindexProductAttributes } from '../../../scripts/reindex-product-attributes';

test('merchant attributes use structured evidence before text and resolve aliases', () => {
  const rules = {
    finish: { normalizer: 'trim_lower', equivalenceTable: { Satin: ['soft satin'] } },
    width: { extractionPatterns: ['[', 'width: ([0-9 ]+mm)'], normalizer: 'remove_spaces' },
    rating: {}, stock: {},
  };
  assert.deepEqual(extractProductAttributes({
    specs: { finish: ' Soft SATIN ', stock: 0 },
    attributes: { finish: 'other', rating: 'A' },
    finish: 'white', description: 'Width: 60 mm',
  }, rules), { finish: 'Satin', width: '60mm', rating: 'A', stock: '0' });
  assert.deepEqual(extractProductAttributes({}), {});
});

test('reindex requires tenant and mapping before opening any database connection', async () => {
  const config = { tenantId: 'merchant', attributeDefinitions: { finish: {} } };
  await assert.rejects(reindexProductAttributes({ ...config, tenantId: ' ' }), /tenant/);
  await assert.rejects(reindexProductAttributes({ ...config, attributeDefinitions: {} }), /attributeDefinitions/);
  await assert.rejects(reindexProductAttributes({ ...config, attributeDefinitions: { projectId: {} } }), /reserved/);
  await assert.rejects(reindexProductAttributes({ ...config, batchSize: 0 }), /batch size/);
});
