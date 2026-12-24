import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SpacePlannerExtensionSchema, calculateMaterialQuantityFromPack } from '@journeyax/business-pack';
import { validateRoomLayout, validateAccessorySafety, type RoomPlacedItem, type AccessoryItem } from '../apps/journeyax-web/src/components/panels/space-planner-domain';
import fixture from './fixtures/business-packs/placemakers-space-planner.json';

const planner = SpacePlannerExtensionSchema.parse(fixture);
const tub: RoomPlacedItem = { uid: 'tub', item: { id: 'supertub-standard', sku: '3622003', name: 'Test tub', category: 'tub', widthMm: 600, heightMm: 900, depthMm: 600, price: null } };
const tape: AccessoryItem = { id: 'tape', sku: '2800871', name: 'Test barrier tape', category: 'all', systemType: 'exterior_barrier', reason: 'Test only', price: null };

test('planner enforces configured room and accessory classifications', () => {
  assert.ok(validateRoomLayout([tub], 'bathroom', planner).length);
  assert.deepEqual(validateRoomLayout([tub], 'laundry', planner), []);
  assert.ok(validateRoomLayout([tub], 'unknown-room', planner).length);
  assert.equal(validateAccessorySafety(tape, 'bathroom', planner).safe, false);
});

test('planner rejects missing configuration and uses the supplied quantity formula', () => {
  assert.ok(validateRoomLayout([tub], 'laundry').length);
  assert.equal(validateAccessorySafety(tape, 'bathroom').safe, false);
  assert.equal(calculateMaterialQuantityFromPack(7, 'lining', planner), 3);
  const revised = { ...planner, calculationFormulas: planner.calculationFormulas.map(formula => ({ ...formula, unitCoverageM2: 4 })) };
  assert.equal(calculateMaterialQuantityFromPack(7, 'lining', revised), 2);
});
