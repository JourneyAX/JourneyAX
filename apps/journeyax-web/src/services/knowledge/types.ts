export interface DocumentMetadata {
  type: DocumentType;
  category?: string;
  collection?: string;
  brand: string;
  sku?: string;
  price?: number;
  currency?: string;
  images?: string[];
  finishes?: string[];
  url?: string;
  /** Structured technical specifications (item code, material, WELS, dimensions, warranty…). */
  specs?: Record<string, string>;
  /** Linked technical documents (install guide, CAD/3D files, spec sheet, warranty PDFs). */
  documents?: { title: string; url: string; kind?: string }[];
  /** Finish/colour variants with their SKUs (and stock status where available). */
  variants?: { sku: string; finish?: string; availability?: string }[];
  /** Full product description. */
  description?: string;
  /** Short / summary description (meta description, subtitle). */
  shortDescription?: string;
  /** Stock status from JSON-LD offers (InStock / OutOfStock). */
  availability?: string;
  /** Inventory count where the page exposes it. */
  inventory?: number;
  /** Selectable product options harvested generically (e.g. { Size: [...], Color: [...] }). */
  options?: Record<string, string[]>;
  /** Aggregate review signal. */
  rating?: number;
  reviewCount?: number;
  /** Brand price range when variants differ. */
  priceMin?: number;
  priceMax?: number;
}

export type DocumentType =
  | 'product'
  | 'troubleshooting'
  | 'design'
  | 'collection'
  | 'installation'
  | 'technical'
  | 'faq'
  | 'pdf'
  | 'general';
