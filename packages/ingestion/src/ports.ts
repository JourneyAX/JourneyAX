/* ─────────────────────────── Converter / Populator ───────────────────────────
 * Classic enterprise-commerce mapping pattern: a Converter owns the SOURCE→TARGET
 * transformation and delegates to ordered, single-responsibility Populators.
 * Each populator fills one concern (price, colour, imagery, stock…), so mapping
 * is composable and testable instead of one procedural blob — and a REVERSE
 * converter enables target→source write-back (order push, PIM export).
 */
export interface Populator<SOURCE, TARGET> {
  /** Stable id — lets a project add/remove/reorder populators by configuration. */
  readonly id: string;
  /** Lower runs first. Identity/base populators should claim low orders. */
  readonly order?: number;
  populate(source: SOURCE, target: TARGET, ctx?: ConversionContext): void | Promise<void>;
}

export interface Converter<SOURCE, TARGET> {
  readonly id: string;
  /** Build a fresh target instance (before populators run). */
  createTarget(source: SOURCE, ctx?: ConversionContext): TARGET;
  /** Run every registered populator, in order, against the target. */
  convert(source: SOURCE, ctx?: ConversionContext): Promise<TARGET>;
  /** Convert onto an EXISTING target — the accumulate/merge case (e.g. many CSV
   *  rows folding into one canonical product). */
  convertInto(source: SOURCE, target: TARGET, ctx?: ConversionContext): Promise<TARGET>;
}

/** Per-conversion metadata (tenant, currency, source flags) available to populators. */
export interface ConversionContext {
  projectId: string;
  currency?: string;
  /** Free-form flags a connector can pass through, e.g. { sublimation: true }. */
  flags?: Record<string, unknown>;
}
