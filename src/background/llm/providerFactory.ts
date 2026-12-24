import {
  DEFAULT_PROVIDER_ID,
  type LLMProviderId
} from '../../shared/llmProviders.js';
import { NvidiaNimClient } from './nvidiaNimClient.js';
import { SubqSavantClient } from './subqSavantClient.js';
import type { LLMInferenceClient, LLMRequest, LLMResponse } from './types.js';

/**
 * Provider-routing implementation of `LLMInferenceClient`.
 * Selects the concrete vendor client dynamically from `request.settings.provider`
 * so changing providers in Options takes effect immediately on the next inference.
 */
export class RoutedLLMClient implements LLMInferenceClient {
  private readonly clients: Record<LLMProviderId, LLMInferenceClient>;

  constructor(clients?: Partial<Record<LLMProviderId, LLMInferenceClient>>) {
    this.clients = {
      'subq-savant': clients?.['subq-savant'] ?? new SubqSavantClient(),
      'nvidia-nim': clients?.['nvidia-nim'] ?? new NvidiaNimClient()
    };
  }

  getClient(provider: LLMProviderId): LLMInferenceClient {
    return this.clients[provider] ?? this.clients[DEFAULT_PROVIDER_ID];
  }

  async infer(request: LLMRequest): Promise<LLMResponse> {
    const client = this.getClient(request.settings.provider);
    return client.infer(request);
  }
}
