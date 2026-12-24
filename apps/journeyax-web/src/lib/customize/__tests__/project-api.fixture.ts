/** The two Studio clients send JSON through the same project service contract. */
export const reply = (status: number, payload: unknown) => ({ ok: status < 400, status, json: async () => payload }) as Response;
export const service = (answer: (url: string, init: any) => any) => {
  const calls: Array<{ url: string; method: string; body?: any }> = [];
  const fetchImpl = (async (url: string, init: any = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : undefined });
    return answer(String(url), init);
  }) as typeof fetch;
  return { calls, deps: { base: 'http://project/api/v1/projects/placemakers', headers: { Authorization: 'Bearer t', 'X-Tenant-ID': 'placemakers' }, fetchImpl } };
};
