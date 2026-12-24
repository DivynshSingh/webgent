import { getProviderDescriptor } from '../../shared/llmProviders.js';
import type { ReasoningEffort } from '../../shared/types.js';
import {
  executeChatCompletionsRequest,
  normalizeChatCompletionsUrl,
  toOpenAIMessages,
  toOpenAITools,
  type ChatCompletionsRequestOptions
} from './openaiCompatibleTransport.js';
import type { LLMInferenceClient, LLMRequest, LLMResponse } from './types.js';

const SUBQ_DESCRIPTOR = getProviderDescriptor('subq-savant');

export function normalizeSubqInvokeUrl(rawUrl: string): string {
  return normalizeChatCompletionsUrl(rawUrl, SUBQ_DESCRIPTOR.defaultInvokeUrl);
}

function mapSubqReasoningEffort(effort: ReasoningEffort): 'low' | 'high' | undefined {
  if (effort === 'none') return undefined;
  if (effort === 'low') return 'low';
  return 'high';
}

/**
 * Concrete LLM inference client for the SubQ Savant OpenAI-compatible API
 * (`https://api.subq.ai/v1/chat/completions`, default model `subq-savant-1.5`).
 */
export class SubqSavantClient implements LLMInferenceClient {
  async infer(request: LLMRequest): Promise<LLMResponse> {
    const { settings } = request;
    const invokeUrl = normalizeSubqInvokeUrl(settings.invokeUrl);

    const payload: Record<string, unknown> = {
      model: settings.model.trim() || SUBQ_DESCRIPTOR.defaultModel,
      messages: toOpenAIMessages(request.systemPrompt, request.messages),
      max_tokens: settings.maxTokens,
      stream: settings.stream
    };

    const mappedEffort = mapSubqReasoningEffort(settings.reasoningEffort);
    if (mappedEffort) {
      payload.reasoning_effort = mappedEffort;
    }

    if (request.tools.length > 0) {
      payload.tools = toOpenAITools(request.tools);
      payload.tool_choice = 'auto';
    }

    const reqOpts: ChatCompletionsRequestOptions = {
      providerName: 'SubQ Savant',
      invokeUrl,
      apiKey: settings.apiKey,
      stream: settings.stream,
      payload,
      idPrefix: 'subq'
    };
    if (request.signal) reqOpts.signal = request.signal;
    if (request.callbacks) reqOpts.callbacks = request.callbacks;

    return executeChatCompletionsRequest(reqOpts);
  }
}
