import type {
  AgentSettings,
  LlmApiRequestLog,
  LlmApiResponseLog
} from '../../shared/types.js';

export interface JsonSchemaProperty {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
  description?: string;
  enum?: string[];
  items?: JsonSchemaProperty;
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, JsonSchemaProperty>;
    required?: string[];
  };
}

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export type AgentTurnMessage =
  | {
      role: 'user';
      text: string;
    }
  | {
      role: 'assistant';
      text: string;
      toolCalls: ToolCall[];
    }
  | {
      role: 'tool';
      toolCallId: string;
      name: string;
      content: string;
      isError?: boolean;
    };

export interface LLMInferenceCallbacks {
  onTextDelta?: (delta: string) => void;
  onReasoningDelta?: (delta: string) => void;
}

export interface LLMRequest {
  settings: AgentSettings;
  systemPrompt: string;
  messages: AgentTurnMessage[];
  tools: ToolDefinition[];
  signal?: AbortSignal;
  callbacks?: LLMInferenceCallbacks;
}

export interface LLMResponseTelemetry {
  req: LlmApiRequestLog;
  resp: LlmApiResponseLog;
}

export interface LLMResponse {
  text: string;
  reasoningText?: string;
  toolCalls: ToolCall[];
  telemetry?: LLMResponseTelemetry;
}

/**
 * Segregated inference interface consumed by the agent loop, decoupled from
 * vendor transport, streaming framing, and payload formatting.
 */
export interface LLMInferenceClient {
  infer(request: LLMRequest): Promise<LLMResponse>;
}
