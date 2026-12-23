import { resolveServiceUrl } from '@journeyax/shared-types';

export interface LlmClientConfig {
  provider?: string;
  /** Per-project key from config (already un-redacted via the internal-key fetch). */
  apiKey?: string;
  /** Optional endpoint override (self-hosted / proxy / gateway). */
  baseUrl?: string;
}

interface Resolved {
  baseURL?: string;
  apiKey: string;
  ok: boolean; // false → no key available anywhere (caller should degrade)
}

/** Resolve endpoint + key for a provider, preferring the project's own key. */
function resolve(provider: string, projectKey?: string, baseUrlOverride?: string): Resolved {
  const key = (name: string) => (projectKey && projectKey.trim()) || process.env[name] || '';
  switch (provider) {
    case 'anthropic': {
      const apiKey = key('ANTHROPIC_API_KEY') || key('CLAUDE_API_KEY');
      return { baseURL: baseUrlOverride || 'https://api.anthropic.com/v1/', apiKey, ok: !!apiKey };
    }
    case 'gemini':
    case 'google': {
      const apiKey = key('GEMINI_API_KEY');
      return {
        baseURL: baseUrlOverride || 'https://generativelanguage.googleapis.com/v1beta/openai/',
        apiKey,
        ok: !!apiKey,
      };
    }
    case 'open-model':
    case 'custom': {
      const apiKey = key('OPEN_MODEL_API_KEY');
      const baseURL = baseUrlOverride || process.env.OPEN_MODEL_BASE_URL;
      return {
        baseURL,
        apiKey: apiKey || '',
        ok: !!baseURL,
      };
    }
    case 'ollama': {
      const apiKey = key('OLLAMA_API_KEY');
      return {
        baseURL: baseUrlOverride || resolveServiceUrl('OLLAMA_BASE_URL', process.env.OLLAMA_BASE_URL, 'http://localhost:11434/v1'),
        apiKey: apiKey || 'ollama',
        ok: true,
      };
    }
    case 'openai': {
      const apiKey = key('OPENAI_API_KEY');
      return { baseURL: baseUrlOverride, apiKey, ok: !!apiKey };
    }
    default: {
      return { baseURL: baseUrlOverride, apiKey: '', ok: false };
    }
  }
}

/**
 * Resolve just the endpoint + key for a project (no client), for callers that
 * speak a protocol the chat-completions SDK doesn't cover — e.g. the Responses
 * API with `web_search`, which school research uses.
 */
export function resolveLlm(config?: LlmClientConfig): { baseURL: string; apiKey: string; ok: boolean; provider: string } {
  const provider = (config?.provider || 'openai').toLowerCase();
  const r = resolve(provider, config?.apiKey, config?.baseUrl);
  if (!r.ok) {
    throw new Error(`[llm/provider] Provider "${provider}" is not configured or missing credentials.`);
  }
  return { baseURL: (r.baseURL || 'https://api.openai.com/v1').replace(/\/$/, ''), apiKey: r.apiKey, ok: r.ok, provider };
}
