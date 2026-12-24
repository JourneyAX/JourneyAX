import { BusinessPackLoader } from './loader';
import { BusinessPackRelease } from './schemas/business-pack.schema';
import { EnvironmentId } from '@journeyax/journey-core';

/**
 * PackRepository
 *
 * Runtime repository providing access to published Business Pack releases.
 * Backed strictly by active immutable database releases; never accesses filesystem packs.
 */
export class PackRepository {
  private loader: BusinessPackLoader;

  constructor(db?: { collection(name: string): unknown }) {
    this.loader = new BusinessPackLoader({ db });
  }

  async loadActivePack(
    tenantId: string,
    environmentId: EnvironmentId = 'production'
  ): Promise<BusinessPackRelease> {
    return this.loader.loadPublished(tenantId, environmentId);
  }

  async loadPinnedPack(
    tenantId: string,
    environmentId: EnvironmentId,
    version: string,
    checksum: string
  ): Promise<BusinessPackRelease> {
    return this.loader.loadPinned(tenantId, environmentId, version, checksum);
  }

  invalidate(tenantId?: string, environmentId?: EnvironmentId): void {
    this.loader.invalidate(tenantId, environmentId);
  }
}
