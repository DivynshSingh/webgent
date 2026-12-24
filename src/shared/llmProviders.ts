export type LLMProviderId = 'subq-savant' | 'nvidia-nim';

export interface LLMProviderDescriptor {
  id: LLMProviderId;
  label: string;
  defaultInvokeUrl: string;
  defaultModel: string;
  keyPlaceholder: string;
  recommendedModels?: readonly string[];
}

/**
 * Central registry of concrete LLM providers.
 * Adding a new provider here automatically exposes it in the Options Deck
 * dropdown and storage validation when paired with a client in `providerFactory.ts`.
 */
export const LLM_PROVIDERS: readonly LLMProviderDescriptor[] = [
  {
    id: 'subq-savant',
    label: 'SubQ Savant',
    defaultInvokeUrl: 'https://api.subq.ai/v1/chat/completions',
    defaultModel: 'subq-savant-1.5',
    keyPlaceholder: 'subq-...',
    recommendedModels: ['subq-savant-1.5', 'subq-savant-latest', 'subq-savant-1.4']
  },
  {
    id: 'nvidia-nim',
    label: 'NVIDIA NIM',
    defaultInvokeUrl: 'https://integrate.api.nvidia.com/v1/chat/completions',
    defaultModel: 'thinkingmachines/inkling-2-mini',
    keyPlaceholder: 'nvapi-...',
    recommendedModels: ['thinkingmachines/inkling-2-mini']
  }
];

export const DEFAULT_PROVIDER_ID: LLMProviderId = 'subq-savant';

const PROVIDER_MAP = new Map<string, LLMProviderDescriptor>(
  LLM_PROVIDERS.map((p) => [p.id, p])
);

export function isValidProviderId(val: unknown): val is LLMProviderId {
  return typeof val === 'string' && PROVIDER_MAP.has(val);
}

export function getProviderDescriptor(id: LLMProviderId): LLMProviderDescriptor {
  return PROVIDER_MAP.get(id) ?? LLM_PROVIDERS[0]!;
}
