import { salesforceSession } from '../../packages/connectors-real/src/connectors/salesforce';
import type { Product } from '../../apps/backoffice-admin/src/lib/pim';
import type { Env } from '../../packages/connectors-real/src/types';

export type Reserve = () => Promise<void>;
export type Article = Pick<Product, 'name' | 'description' | 'category' | 'material' | 'sku'>;
export function productCode(tenant: string, article: Article) {
  if (!/^[a-z0-9-]{1,42}$/.test(tenant) || !/^[a-z0-9_.-]{1,64}$/i.test(article.sku))
    throw Error('Unsafe product key');
  return 'JAX-' + tenant + '-' + article.sku;
}

/** Dedicated server workflow. No catalogue writes are exposed as model tools. */
export function crmCatalogue(env: Env) {
  const { api, query } = salesforceSession(env, { fetchImpl: fetch, now: Date.now });
  return async (tenant: string, p: Article, reserve: Reserve) => {
    const code = productCode(tenant, p);
    const name = p.name.slice(0, 255);
    const description = [p.description, 'Category: ' + p.category, 'ERP: ' + p.material].join('\n').trim();
    if (description.length > 4000 || name !== p.name) throw Error('Salesforce field length');
    async function lookup() {
      const result = await query(
        "SELECT Id,ProductCode,Name,Description,IsActive FROM Product2 WHERE ProductCode = '" +
          code +
          "' LIMIT 2"
      );
      if (result.totalSize === 0 && !result.records.length) return;
      const r = result.records[0];
      if (
        result.totalSize !== 1 ||
        result.records.length !== 1 ||
        !r?.Id ||
        r.ProductCode !== code ||
        r.Name !== name ||
        r.Description !== description ||
        r.IsActive !== false
      )
        throw Error('Salesforce conflict');
      return String(r.Id);
    }
    const existing = await lookup();
    if (existing) return existing;
    await reserve();
    const saved = await api('POST', '/sobjects/Product2', {
      body: { Name: name, ProductCode: code, Description: description, IsActive: false },
    });
    const id = await lookup();
    if (!id || !saved?.success || saved.id !== id) throw Error('Salesforce confirmation missing');
    return id;
  };
}

export function akeneoCatalogue(env: Env) {
  const base = new URL(env.AKENEO_BASE_URL!);
  if (
    base.protocol !== 'https:' ||
    !base.hostname.endsWith('.cloud.akeneo.com') ||
    base.port ||
    env.AKENEO_ENVIRONMENT !== 'dev' ||
    env.AKENEO_TENANT_HOST !== base.hostname ||
    base.origin + '/' !== base.href ||
    base.username ||
    base.password
  )
    throw Error('A pinned Akeneo DEV tenant is required');
  const options = { redirect: 'error' } as const;
  let token = '';
  async function request(path: string, init: RequestInit = {}) {
    if (!token) {
      if (!env.AKENEO_CLIENT_ID || !env.AKENEO_CLIENT_SECRET || !env.AKENEO_USERNAME || !env.AKENEO_PASSWORD)
        throw Error('Akeneo API connection missing');
      const auth = Buffer.from(env.AKENEO_CLIENT_ID + ':' + env.AKENEO_CLIENT_SECRET).toString('base64');
      const res = await fetch(new URL('/api/oauth/v1/token', base), {
        ...options,
        signal: AbortSignal.timeout(20000),
        method: 'POST',
        headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          grant_type: 'password',
          username: env.AKENEO_USERNAME,
          password: env.AKENEO_PASSWORD,
        }),
      });
      if (!res.ok || !(token = (await res.json()).access_token)) throw Error('Akeneo authentication failed');
    }
    const res = await fetch(new URL('/api/rest/v1/' + path, base), {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    });
    if (res.status === 401) token = '';
    return res;
  }
  const read = async (path: string) => {
    const res = await request(path);
    if (res.status === 404) return null;
    if (!res.ok) throw Error('Akeneo read failed');
    return res.json();
  };
  const publish = async (tenant: string, p: Article, reserve: Reserve) => {
    const identifier = productCode(tenant, p);
    const category = 'jax_' + tenant.replace(/-/g, '_') + '_' + env.AKENEO_CATALOGUE_CODE;
    const family = env.AKENEO_FAMILY;
    const name = env.AKENEO_NAME_ATTRIBUTE,
      description = env.AKENEO_DESCRIPTION_ATTRIBUTE;
    if (
      !family ||
      !name ||
      !description ||
      !env.AKENEO_CATALOGUE_CODE ||
      name === description ||
      ![family, name, description, category].every((s) => /^[a-zA-Z0-9_]{1,100}$/.test(s))
    )
      throw Error('Invalid Akeneo mapping');
    const value = async (code: string, data: string) => {
      const attr = await read('attributes/' + code);
      if (
        !attr ||
        !['pim_catalog_text', 'pim_catalog_textarea'].includes(attr.type) ||
        (attr.localizable && !env.AKENEO_LOCALE) ||
        (attr.scopable && !env.AKENEO_CHANNEL)
      )
        throw Error('Check Akeneo attributes');
      return [
        {
          data,
          locale: attr.localizable ? env.AKENEO_LOCALE : null,
          scope: attr.scopable ? env.AKENEO_CHANNEL : null,
        },
      ];
    };
    const values = {
      [name]: await value(name, p.name),
      [description]: await value(description, p.description),
    };
    const record = { identifier, enabled: false, categories: [category], family, values };
    async function lookup() {
      const r = await read('products/' + encodeURIComponent(identifier));
      if (r === null) return;
      if (
        r.identifier !== identifier ||
        r.enabled !== false ||
        r.family !== family ||
        !r.categories?.includes(category) ||
        !Object.entries(values).every(([k, [expected]]) =>
          r.values?.[k]?.some(
            (f: any) => f.data === expected.data && f.scope === expected.scope && f.locale === expected.locale
          )
        )
      )
        throw Error('Akeneo conflict');
      return identifier;
    }
    if (await lookup()) return identifier;
    const familyRecord = await read('families/' + family);
    if (
      familyRecord?.code !== family ||
      ![name, description].every((code) => familyRecord.attributes?.includes(code))
    )
      throw Error('Akeneo family mismatch');
    await reserve();
    if (!(await read('categories/' + category))) {
      const res = await request('categories', {
        method: 'POST',
        body: JSON.stringify({
          code: category,
          parent: null,
          labels: { [env.AKENEO_LOCALE || 'en_US']: 'JAX | ' + tenant },
        }),
      });
      if (!res.ok && !(await read('categories/' + category))) throw Error('Akeneo catalogue unavailable');
    }
    const answer = await request('products', { method: 'POST', body: JSON.stringify(record) });
    if (!answer.ok || !(await lookup())) throw Error('Akeneo confirmation missing');
    return identifier;
  };
  async function checkConnection() {
    const family = env.AKENEO_FAMILY;
    const codes = [env.AKENEO_NAME_ATTRIBUTE, env.AKENEO_DESCRIPTION_ATTRIBUTE];
    if (
      !family ||
      !codes[0] ||
      !codes[1] ||
      codes[0] === codes[1] ||
      ![family, ...codes].every((c) => c && /^[a-zA-Z0-9_]{1,100}$/.test(c))
    )
      throw Error('DEV mapping required');
    const f = await read('families/' + family);
    for (const code of codes) {
      if (!f?.attributes?.includes(code)) throw Error('Unmapped field');
      const attr = await read('attributes/' + code);
      if (
        !['pim_catalog_text', 'pim_catalog_textarea'].includes(attr?.type) ||
        (attr.localizable && !env.AKENEO_LOCALE) ||
        (attr.scopable && !env.AKENEO_CHANNEL)
      )
        throw Error('Check PIM text field scope');
    }
    if (!(await read('categories?limit=1'))?._embedded?.items) throw Error('Category access required');
  }
  return Object.assign(publish, { checkConnection });
}
