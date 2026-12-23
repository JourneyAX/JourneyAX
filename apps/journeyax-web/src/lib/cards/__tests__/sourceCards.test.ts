import assert from 'node:assert/strict';
import { mapAccessoriesCard, mapProductsCard, mapQuoteCard } from '../mappers';
import type { ServerQuote } from '../../types';

const products = mapProductsCard([
  { name: 'Unidentified item', description: '' },
  { sku: '  P1  ', name: 'Board', description: 'Matches the selected size' },
  { sku: 'p1', name: 'Duplicate board', description: '' },
]).products;
assert.deepEqual(products.map(product => product.sku), ['P1']);
assert.equal(products[0].reason, 'Matches the selected size');

const accessories = mapAccessoriesCard([
  { name: 'Unidentified item', group: 'required' },
  { sku: 'A1', name: 'Verified catalogue accessory', group: 'optional' },
]);
assert.deepEqual(accessories.groups.map(group => group.key), ['optional']);
assert.equal(accessories.groups[0].items[0].sku, 'A1');

const quote: ServerQuote = {
  quoteId: 'Q1', title: 'Materials', currency: 'NZD', symbol: '$',
  lines: [{ sku: 'P1', name: 'Board', quantity: 2, unitPrice: 20, lineTotal: 40, sourceOfPrice: 'catalogue', inStock: true }],
  subtotal: 40, discountRate: 0, discount: 0, taxRate: 0.15, tax: 6, total: 46,
  validation: { ok: false, errors: ['Review compatibility'], warnings: ['Stock requires confirmation'] },
  status: 'draft', expiresAt: '2027-01-01T00:00:00Z',
};
const card = mapQuoteCard(quote, { complianceBadge: 'Merchant badge', selectedBranchName: 'Branch', fulfilment: { branches: [{ id: 'B1', name: 'Branch' }] } });
assert.equal(card.compliance, undefined);
assert.equal(card.fulfilment?.status, undefined);
assert.equal(card.lines[0].stockLabel, undefined);
assert.equal(card.totals.total, 46);
assert.deepEqual(card.notes.map(note => note.text), ['Review compatibility', 'Stock requires confirmation']);
const verified = mapQuoteCard({ ...quote, validation: { ok: true, errors: [], warnings: [] } });
assert.equal(verified.compliance, undefined, 'No default compatibility claim');
console.log('Source-backed cards: verified identifiers, source totals and no unsupported stock or compliance claims.');
