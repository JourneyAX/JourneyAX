/** Published configuration is required for every storefront. */
export function handleConfigFailure(projectId: string): Response {
  return json({ error: 'CanonicalConfigurationUnavailable', tenantId: projectId, message: 'Published storefront configuration is unavailable.' }, { status: 503 });
}

export function json(data: any, init?: ResponseInit) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) }
  });
}
