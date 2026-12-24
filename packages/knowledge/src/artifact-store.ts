import { createHash } from 'node:crypto';

export interface OkfArtifactStore {
  put(key: string, bytes: Uint8Array, checksum: string): Promise<string>;
  verify(key: string, checksum: string): Promise<boolean>;
}

export function okfArtifactKey(input: { tenantId: string; environmentId: string; releaseId: string; checksum: string }): string {
  for (const [field, value] of Object.entries(input)) {
    if (!/^[a-zA-Z0-9._-]+$/.test(value) || value === '.' || value === '..') throw new Error(`Invalid OKF artifact ${field}`);
  }
  return `${input.tenantId}/${input.environmentId}/${input.releaseId}/${input.checksum}/bundle.zip`;
}

export function okfArtifactChecksum(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Uses GCS JSON API with generation precondition zero for write-once snapshots. */
export class GcsOkfArtifactStore implements OkfArtifactStore {
  constructor(private readonly bucket: string, private readonly tokenProvider?: () => Promise<string>) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(bucket)) throw new Error('Invalid GCS bucket');
  }

  private async token(): Promise<string> {
    if (this.tokenProvider) return this.tokenProvider();
    const { GoogleAuth } = require('google-auth-library') as typeof import('google-auth-library');
    const client = await new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/devstorage.read_write'] }).getClient();
    const result = await client.getAccessToken();
    if (!result.token) throw new Error('GCS access token unavailable');
    return result.token;
  }

  async put(key: string, bytes: Uint8Array, checksum: string): Promise<string> {
    if (okfArtifactChecksum(bytes) !== checksum.replace(/^sha256:/, '')) throw new Error('OKF artifact checksum mismatch');
    const url = `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(this.bucket)}/o?uploadType=media&name=${encodeURIComponent(key)}&ifGenerationMatch=0`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await this.token()}`, 'Content-Type': 'application/zip' },
      body: Buffer.from(bytes),
    });
    if (response.status === 412) {
      if (!await this.verify(key, checksum)) throw new Error('Immutable GCS object exists with a different checksum');
    } else if (!response.ok) {
      throw new Error(`GCS immutable upload failed: HTTP ${response.status}`);
    }
    return `gs://${this.bucket}/${key}`;
  }

  async verify(key: string, checksum: string): Promise<boolean> {
    if (!key || key.split('/').some((part) => !part || part === '.' || part === '..')) throw new Error('Invalid GCS object key');
    const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(this.bucket)}/o/${encodeURIComponent(key)}?alt=media`;
    const response = await fetch(url, { headers: { Authorization: `Bearer ${await this.token()}` } });
    if (response.status === 404) return false;
    if (!response.ok) throw new Error(`GCS artifact read failed: HTTP ${response.status}`);
    return okfArtifactChecksum(new Uint8Array(await response.arrayBuffer())) === checksum.replace(/^sha256:/, '');
  }
}
