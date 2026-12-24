import { connectToDatabase } from '@journeyax/database';

export interface TenantConnectionRecord {
  tenantId: string;
  environmentId: string;
  connectionRef: string;
  provider?: string;
  status?: 'active' | 'inactive' | 'revoked' | string;
  enabled?: boolean;
  createdAt?: string | Date;
}

export interface IConnectionOwnershipRepository {
  validateOwnership(
    tenantId: string,
    environmentId: string,
    connectionRef: string
  ): Promise<boolean>;
}

/**
 * DurableConnectionOwnershipRepository
 * Validates tenant/environment ownership of connection references strictly against
 * authoritative, active records in the tenant_connections collection.
 *
 * Rules:
 * 1. Fails closed if database is unavailable or inputs are missing/blank.
 * 2. Never infers ownership from connectionRef naming or substrings.
 * 3. Never treats arbitrary tenant_secrets as connection ownership.
 * 4. Requires active lifecycle (status != 'revoked'/'inactive' and enabled != false).
 * 5. Requires a declared provider.
 */
export class DurableConnectionOwnershipRepository implements IConnectionOwnershipRepository {
  constructor(
    private dbOrProvider?: any | (() => Promise<any> | any)
  ) {}

  private async getDb(): Promise<any> {
    if (typeof this.dbOrProvider === 'function') {
      return await this.dbOrProvider();
    }
    if (this.dbOrProvider) {
      return this.dbOrProvider;
    }
    const uri = process.env.MONGODB_URI;
    if (!uri || uri.trim() === '') {
      return null;
    }
    try {
      const dbName = process.env.MONGODB_DB_NAME || 'journeyx';
      const { db } = await connectToDatabase(uri, dbName);
      return db;
    } catch {
      return null;
    }
  }

  async validateOwnership(
    tenantId: string,
    environmentId: string,
    connectionRef: string
  ): Promise<boolean> {
    if (!tenantId || !environmentId || !connectionRef) {
      return false;
    }
    const normTenant = tenantId.trim();
    const normEnv = environmentId.trim();
    const normConn = connectionRef.trim();

    if (!normTenant || !normEnv || !normConn) {
      return false;
    }

    try {
      const db = await this.getDb();
      if (!db) {
        return false;
      }

      // Query authoritative tenant_connections collection ONLY.
      // Arbitrary tenant_secrets are strictly forbidden from masquerading as connection ownership.
      const connectionDoc = await db.collection('tenant_connections').findOne({
        tenantId: normTenant,
        environmentId: { $in: [normEnv, 'all'] },
        connectionRef: normConn,
      });

      if (!connectionDoc) {
        return false;
      }

      // Enforce active lifecycle state
      if (
        connectionDoc.status === 'revoked' ||
        connectionDoc.status === 'inactive' ||
        connectionDoc.enabled === false
      ) {
        return false;
      }

      const provider = connectionDoc.provider;
      if (typeof provider !== 'string' || !provider.trim()) return false;
      return true;
    } catch {
      return false;
    }
  }
}
