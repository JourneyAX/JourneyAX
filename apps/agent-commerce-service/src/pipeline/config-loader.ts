import { Injectable } from '@nestjs/common';

/** Published project settings used by the commerce compatibility endpoints. */
export interface LoadedProjectConfig {
  provider?: string;              // ai.provider — openai | anthropic | gemini | ollama
  model?: string;                 // ai.model — per-project reasoning model
  temperature?: number;           // ai.temperature
  maxTokens?: number;             // ai.maxTokens — open-model reply budget (default 768 in the agent)
  intentModel?: string;           // ai.intentModel — 'project' = classify on the project's own model/provider
  /** Sample-customer demo fixtures (profiles, orders, offers, inventory) — read
   *  through the customerHistory tools, bound to the request's demo principal. */
  demoCustomers?: any;
  /** Product-matching config: quantity caps enforced at bag time, and storage
   *  capacity facts for the recommendStorage tool. (hand-offs are storefront-side.) */
  purchaseLimits?: any[];
  storageGuide?: any[];
  apiKey?: string;                // ai.apiKey — per-project LLM key (un-redacted via internal-key fetch)
  baseUrl?: string;               // ai.baseUrl — optional endpoint override
  companyName?: string;           // the business's CURRENT trading name
  formerNames?: string[];         // prior names, rewritten to companyName in derived text
  systemName?: string;            // persona.systemName
  systemPromptOverrides?: string; // persona.systemPromptOverrides
  journeyGuidance?: string;       // persona.journeyGuidance (goals, not stages)
  capabilities?: string[];        // enabled agent capabilities (runtime toolset)
  commerceMode?: string;          // 'cart' (B2C guided journey) | 'quote' (B2B/fixtures)
  pricing?: { currency?: string; symbol?: string; taxRate?: number; discountRate?: number }; // project.pricing (authoritative money rules)
  stripe?: { secretKey?: string; enabled: boolean };  // integrations.stripe (per-project payment key)
  scope?: ProjectScopeSlice;      // scope.rooms/categories — which spaces this business serves
  contextDimensions?: ContextDimension[]; // project-configured dims the agent extracts + scopes by
  configVersion?: number;         // which PUBLISHED config version this turn runs on (audit/trace)
  /**
   * configurator.sizeScale — the sizes this brand actually sells. Roster import
   * checks against it; with no scale we report a size as UNVERIFIED rather than
   * accepting it, because an unchecked size ships garments nobody can wear.
   */
  sizeScale?: string[];
  /**
   * configurator.productType — 'garment' (Three.js over a per-SKU mesh) or
   * 'candy' (a client-side composited disc, no server render). The agent skips
   * the garment render/validate for a candy so it never reports a design
   * "not displayable" over a panel that opened fine.
   */
  configuratorType?: string;
}

/** The scope slice the agent uses to classify + bound the journey by space. */
export interface ProjectScopeSlice {
  rooms?: string[];       // ["Bathroom","Kitchen","Laundry"] — served spaces
  categories?: string[];  // ["basin","toilet","tapware"] — served product categories
}

/** A project-configured context dimension (generic replacement for the fixed space classifier). */
export interface ContextDimension {
  key: string;
  label?: string;
  values?: string[];
  description?: string;
  scoping?: boolean;         // value outside `values` ⇒ out-of-scope
  filtersRetrieval?: boolean; // extracted value scopes retrieval
  /** Ask this as tappable chips when still unknown (the business's own journey question). */
  askWhenMissing?: boolean;
  /** The question wording for those chips ("Which game are the cards for?"). */
  question?: string;
  /** Once known, an item naming a SIBLING value never reaches a card ("Standard" vs "Japanese"). */
  hardFilter?: boolean;
  /** Per-value aliases read straight from the customer's words ("commander", "edh" → Magic). */
  aliases?: Record<string, string[]>;
  /** Filled in code from another dimension — size from game — never asked. `*` = default. */
  derive?: { from: string; map: Record<string, string> };
}

@Injectable()
export class ConfigLoader {
  constructor(
    private readonly projectServiceUrl = process.env.PROJECT_SERVICE_URL_HTTP ||
      process.env.PROJECT_SERVICE_URL ||
      'http://localhost:8082',
  ) {}

  /**
   * Load the tenant's published config (model + persona + journey guidance).
   * Genuinely fails closed: returns null when the published configuration is missing,
   * invalid, or unavailable. Never returns {} to fall back to an environment model.
   */
  async loadProjectConfig(tenantId: string): Promise<LoadedProjectConfig | null> {
    try {
      // PUBLISHED config, not the live draft (FR-CONFIG-002): back-office edits only
      // reach conversations after an explicit Publish.
      const res = await fetch(
        `${this.projectServiceUrl}/api/v1/projects/${encodeURIComponent(tenantId)}/published`,
        { headers: { 'X-Tenant-ID': tenantId, 'X-Internal-Key': process.env.INTERNAL_API_KEY || '' } },
      );
      if (!res.ok) {
        return null;
      }
      const p: any = await res.json();
      if (!p || typeof p !== 'object' || Object.keys(p).length === 0) {
        return null;
      }
      return {
        provider: p?.ai?.provider,
        model: p?.ai?.model,
        temperature: p?.ai?.temperature,
        maxTokens: p?.ai?.maxTokens,
        intentModel: typeof p?.ai?.intentModel === 'string' ? p.ai.intentModel : undefined,
        demoCustomers: p?.demoCustomers && typeof p.demoCustomers === 'object' ? p.demoCustomers : undefined,
        purchaseLimits: Array.isArray(p?.purchaseLimits) ? p.purchaseLimits : undefined,
        storageGuide: Array.isArray(p?.storageGuide) ? p.storageGuide : undefined,
        apiKey: p?.ai?.apiKey,
        baseUrl: p?.ai?.baseUrl,
        companyName: p?.companyName || p?.name,
        formerNames: Array.isArray(p?.formerNames) ? p.formerNames : undefined,
        systemName: p?.persona?.systemName,
        systemPromptOverrides: p?.persona?.systemPromptOverrides,
        journeyGuidance: p?.persona?.journeyGuidance,
        capabilities: Array.isArray(p?.capabilities) ? p.capabilities : undefined,
        commerceMode: p?.commerceMode === 'cart' ? 'cart' : 'quote',
        scope: {
          rooms: Array.isArray(p?.scope?.rooms) ? p.scope.rooms : undefined,
          categories: Array.isArray(p?.scope?.categories) ? p.scope.categories : undefined,
        },
        contextDimensions: this.resolveDimensions(p),
        configVersion: typeof p?.activeVersion === 'number' ? p.activeVersion : undefined,
        configuratorType: p?.configurator?.productType || undefined,
        sizeScale: Array.isArray(p?.configurator?.sizeScale) ? p.configurator.sizeScale : undefined,
        pricing: p?.pricing ? {
          currency: p.pricing.currency,
          symbol: p.pricing.symbol,
          taxRate: typeof p.pricing.taxRate === 'number' ? p.pricing.taxRate : undefined,
          discountRate: typeof p.pricing.discountRate === 'number' ? p.pricing.discountRate : undefined,
        } : undefined,
        stripe: p?.integrations?.stripe ? {
          secretKey: p.integrations.stripe.secretKey,
          enabled: !!p.integrations.stripe.enabled,
        } : undefined,
      };
    } catch (err) {
      console.warn('[ConfigLoader] could not load project config:', (err as Error).message);
      return null;
    }
  }

  /**
   * Resolve the project's context dimensions. If the project configures them
   * explicitly, use those. Otherwise synthesise a scoping "space" dimension from
   * scope.rooms so existing room-based projects (Caroma) keep working unchanged.
   */
  private resolveDimensions(p: any): ContextDimension[] | undefined {
    if (Array.isArray(p?.contextDimensions) && p.contextDimensions.length) {
      return p.contextDimensions
        .filter((d: any) => d && typeof d.key === 'string')
        .map((d: any) => ({
          key: d.key,
          label: d.label,
          values: Array.isArray(d.values) ? d.values : undefined,
          description: d.description,
          scoping: d.scoping !== false,          // default: dimensions with values gate scope
          filtersRetrieval: d.filtersRetrieval !== false, // default: used as a retrieval hint
          askWhenMissing: d.askWhenMissing === true,
          question: typeof d.question === 'string' ? d.question : undefined,
          hardFilter: d.hardFilter === true,
          aliases: d.aliases && typeof d.aliases === 'object' ? d.aliases : undefined,
          derive: d.derive && typeof d.derive.from === 'string' && d.derive.map && typeof d.derive.map === 'object' ? { from: d.derive.from, map: d.derive.map } : undefined,
        }));
    }
    const rooms = Array.isArray(p?.scope?.rooms) ? p.scope.rooms.filter(Boolean) : [];
    if (rooms.length) {
      return [{ key: 'space', label: 'Space', values: rooms, scoping: true, filtersRetrieval: true }];
    }
    return undefined;
  }
}
