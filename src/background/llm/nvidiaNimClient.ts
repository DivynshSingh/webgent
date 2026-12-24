import { getProviderDescriptor } from '../../shared/llmProviders.js';
import {
  executeChatCompletionsRequest,
  normalizeChatCompletionsUrl,
  toOpenAIMessages,
  toOpenAITools,
  type ChatCompletionsRequestOptions
} from './openaiCompatibleTransport.js';
import type { LLMInferenceClient, LLMRequest, LLMResponse } from './types.js';

const NIM_DESCRIPTOR = getProviderDescriptor('nvidia-nim');

export function normalizeNimInvokeUrl(rawUrl: string): string {
  return normalizeChatCompletionsUrl(rawUrl, NIM_DESCRIPTOR.defaultInvokeUrl);
}

/**
 * Concrete LLM inference client for NVIDIA NIM Chat Completions
 * (`https://integrate.api.nvidia.com/v1/chat/completions`).
 */
export class NvidiaNimClient implements LLMInferenceClient {
  async infer(request: LLMRequest): Promise<LLMResponse> {
    const { settings } = request;
    const invokeUrl = normalizeNimInvokeUrl(settings.invokeUrl);

    const payload: Record<string, unknown> = {
      model: settings.model.trim() || NIM_DESCRIPTOR.defaultModel,
      messages: toOpenAIMessages(request.systemPrompt, request.messages),
      temperature: settings.temperature,
      top_p: settings.topP,
      max_tokens: settings.maxTokens,
      stream: settings.stream
    };

    if (settings.reasoningEffort !== 'none') {
      payload.reasoning_effort = settings.reasoningEffort;
    }

    if (request.tools.length > 0) {
      payload.tools = toOpenAITools(request.tools);
      payload.tool_choice = 'auto';
    }

    const reqOpts: ChatCompletionsRequestOptions = {
      providerName: 'NVIDIA NIM',
      invokeUrl,
      apiKey: settings.apiKey,
      stream: settings.stream,
      payload,
      idPrefix: 'nim'
    };
    if (request.signal) reqOpts.signal = request.signal;
    if (request.callbacks) reqOpts.callbacks = request.callbacks;

    return executeChatCompletionsRequest(reqOpts);
  }
}
