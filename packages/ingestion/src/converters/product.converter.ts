/** Fold feed rows into a canonical product. */
import { AbstractConverter } from './base.converter';
import { ConversionContext } from '../ports';
import {
  CanonicalProduct, FeedRow, clean, defaultProductPopulators,
} from '../populators/product.populators';

export class FeedRowToProductConverter extends AbstractConverter<FeedRow, CanonicalProduct> {
  readonly id = 'feed-row->product';

  constructor(attributeDefinitions?: Record<string, any>) {
    super(defaultProductPopulators(attributeDefinitions));
  }

  createTarget(row: FeedRow, ctx?: ConversionContext): CanonicalProduct {
    return {
      parentSku: clean(row.Parent_SKU),
      name: clean(row.Item_Name) || clean(row.Parent_SKU),
      isSublimation: Boolean(ctx?.flags?.sublimation),
      colors: [], sizes: [], images: [], swatchImages: [], sizeChartImages: [], videos: [],
      variants: [], variantCount: 0,
      attributes: {},
    };
  }
}
