import { Injectable } from '@nestjs/common';

/** Published settings needed by the existing roster, quote and school-research endpoints. */
export interface LoadedProjectConfig {
  provider?: string;
  apiKey?: string;
  baseUrl?: string;
  researchModel?: string;
  companyName?: string;
  sizeScale?: string[];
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
      const environment = process.env.COMMERCE_ENVIRONMENT || 'production';
      const res = await fetch(
        `${this.projectServiceUrl}/api/v1/projects/${encodeURIComponent(tenantId)}/published?environmentId=${encodeURIComponent(environment)}`,
        { headers: { 'X-Tenant-ID': tenantId, 'X-Internal-Key': process.env.INTERNAL_API_KEY || '' } },
      );
      if (!res.ok) {
        return null;
      }
      const p: any = await res.json();
      if (!p || typeof p !== 'object' || p.published === false || Object.keys(p).length === 0) {
        return null;
      }
      return {
        provider: p.ai?.provider,
        apiKey: p.ai?.apiKey,
        baseUrl: p.ai?.baseUrl,
        researchModel: p.ai?.researchModel,
        companyName: p.companyName || p.name,
        sizeScale: Array.isArray(p.configurator?.sizeScale) ? p.configurator.sizeScale : undefined,
      };
    } catch (err) {
      console.warn('[ConfigLoader] could not load project config:', (err as Error).message);
      return null;
    }
  }

}
