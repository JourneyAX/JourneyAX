/** Space planner view types and Business Pack validation adapters. */
import {
  SpacePlannerExtension,
  validateRoomLayoutAgainstPack,
  validateAccessoryCompatibilityAgainstPack,
} from '@journeyax/business-pack';

export interface CabinetItem {
  id: string;
  name: string;
  category: 'base' | 'overhead' | 'tall' | 'appliance' | 'tub' | 'lining';
  widthMm: number;
  heightMm: number;
  depthMm: number;
  price: number | null;
  currency?: string;
  sku: string;
  imageUrl: string;
}

export interface RoomPlacedItem {
  uid: string;
  item: Omit<CabinetItem, 'imageUrl'> & { imageUrl?: string };
  quantity?: number;
}

export function validateRoomLayout(
  items: RoomPlacedItem[],
  currentRoom: string,
  packExtension?: SpacePlannerExtension
): string[] {
  if (!packExtension) {
    return [
      '[Configuration Required] Space Planner requires an active Business Pack spacePlanner extension. Failing closed.',
    ];
  }

  return validateRoomLayoutAgainstPack(
    items.map((p) => ({
      sku: p.item.sku,
      category: p.item.category,
      componentId: p.item.id,
      quantity: p.quantity,
    })),
    currentRoom,
    packExtension
  );
}

export interface AccessoryItem {
  id: string;
  name: string;
  sku: string;
  price: number | null;
  currency?: string;
  reason: string;
  category: CabinetItem['category'] | 'all';
  systemType: SpacePlannerExtension['compatibilityClassifications'][number]['systemType'];
}

export function validateAccessorySafety(
  acc: AccessoryItem,
  room: string,
  packExtension?: SpacePlannerExtension
): { safe: boolean; reason?: string } {
  if (!packExtension) {
    return {
      safe: false,
      reason:
        '[Configuration Required] Space Planner requires an active Business Pack spacePlanner extension. Failing closed.',
    };
  }

  const packResult = validateAccessoryCompatibilityAgainstPack(
    [{ sku: acc.sku, systemType: acc.systemType, category: acc.category }],
    room,
    packExtension
  );
  if (!packResult.valid) {
    return {
      safe: false,
      reason:
        packResult.errors[0] ||
        `Accessory (${acc.name} - SKU ${acc.sku}) is incompatible with ${room} in active Business Pack.`,
    };
  }
  return { safe: true };
}
