import type {
  AgentTurnMessage,
  LLMInferenceCallbacks,
  LLMResponse,
  ToolCall,
  ToolDefinition
} from './types.js';

export interface ChatCompletionsRequestOptions {
  providerName: string;
  invokeUrl: string;
  apiKey: string;
  stream: boolean;
  payload: Record<string, unknown>;
  idPrefix: string;
  signal?: AbortSignal;
  callbacks?: LLMInferenceCallbacks;
}

interface ChatCompletionNonStreamResponse {
  choices?: Array<{
    message?: {
      content?: string | null;
      reasoning_content?: string | null;
      reasoning?: string | null;
      tool_calls?: Array<{
        id?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
  }>;
}

interface ChatCompletionStreamChunk {
  choices?: Array<{
    delta?: {
      content?: string | null;
      reasoning_content?: string | null;
      reasoning?: string | null;
      tool_calls?: Array<{
        index?: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
  }>;
}

export function normalizeChatCompletionsUrl(rawUrl: string, fallbackUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return fallbackUrl;
  const withoutTrailing = trimmed.replace(/\/+$/, '');
  if (withoutTrailing.endsWith('/chat/completions')) {
    return withoutTrailing;
  }
  if (withoutTrailing.endsWith('/v1')) {
    return `${withoutTrailing}/chat/completions`;
  }
  return withoutTrailing;
}

export function toOpenAIMessages(
  systemPrompt: string,
  messages: AgentTurnMessage[]
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [{ role: 'system', content: systemPrompt }];

  for (const msg of messages) {
    if (msg.role === 'user') {
      out.push({ role: 'user', content: msg.text });
    } else if (msg.role === 'assistant') {
      const entry: Record<string, unknown> = {
        role: 'assistant',
        content: msg.text || null
      };
      if (msg.toolCalls.length > 0) {
        entry.tool_calls = msg.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.args)
          }
        }));
      }
      out.push(entry);
    } else {
      out.push({
        role: 'tool',
        tool_call_id: msg.toolCallId,
        content: msg.content
      });
    }
  }

  return out;
}

export function toOpenAITools(tools: ToolDefinition[]): Array<{
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: ToolDefinition['parameters'];
  };
}> {
  return tools.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters
    }
  }));
}

export async function executeChatCompletionsRequest(
  opts: ChatCompletionsRequestOptions
): Promise<LLMResponse> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: opts.stream ? 'text/event-stream' : 'application/json'
  };
  if (opts.apiKey.trim()) {
    headers.Authorization = `Bearer ${opts.apiKey.trim()}`;
  }

  const fetchInit: RequestInit = {
    method: 'POST',
    headers,
    body: JSON.stringify(opts.payload)
  };
  if (opts.signal) {
    fetchInit.signal = opts.signal;
  }

  const response = await fetch(opts.invokeUrl, fetchInit);
  if (!response.ok) {
    const errText = await safeReadErrorText(response);
    throw new Error(`${opts.providerName} API error (${response.status}): ${errText}`);
  }

  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  if (opts.stream && response.body && !contentType.includes('application/json')) {
    return parseSseStream(response.body, opts.idPrefix, opts.callbacks);
  }

  const json = (await response.json()) as ChatCompletionNonStreamResponse;
  return parseJsonResponse(json, opts.idPrefix);
}

function parseJsonResponse(
  data: ChatCompletionNonStreamResponse,
  idPrefix: string
): LLMResponse {
  const msg = data.choices?.[0]?.message;
  const toolCalls: ToolCall[] = (msg?.tool_calls ?? [])
    .filter((tc) => Boolean(tc.function?.name))
    .map((tc, idx) => ({
      id: tc.id || `${idPrefix}-${Date.now()}-${idx}`,
      name: tc.function!.name!,
      args: safeParseJsonObject(tc.function?.arguments)
    }));

  const reasoningText = (msg?.reasoning_content ?? msg?.reasoning ?? '').trim();
  const res: LLMResponse = {
    text: (msg?.content ?? '').trim(),
    toolCalls
  };
  if (reasoningText) {
    res.reasoningText = reasoningText;
  }
  return res;
}

async function parseSseStream(
  body: ReadableStream<Uint8Array>,
  idPrefix: string,
  callbacks?: LLMInferenceCallbacks
): Promise<LLMResponse> {
  const reader = body.getReader();
  const decoder = new TextDecoder();

  let buffer = '';
  let text = '';
  let reasoningText = '';
  const toolBuilders = new Map<
    number,
    { id: string; name: string; rawArgs: string }
  >();

  const processLine = (line: string): void => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') return;

    let chunk: ChatCompletionStreamChunk;
    try {
      chunk = JSON.parse(payload) as ChatCompletionStreamChunk;
    } catch {
      return;
    }

    const delta = chunk.choices?.[0]?.delta;
    if (!delta) return;

    if (typeof delta.content === 'string' && delta.content.length > 0) {
      text += delta.content;
      callbacks?.onTextDelta?.(delta.content);
    }

    const reasoningDelta = delta.reasoning_content ?? delta.reasoning;
    if (typeof reasoningDelta === 'string' && reasoningDelta.length > 0) {
      reasoningText += reasoningDelta;
      callbacks?.onReasoningDelta?.(reasoningDelta);
    }

    if (Array.isArray(delta.tool_calls)) {
      for (const part of delta.tool_calls) {
        const idx = typeof part.index === 'number' ? part.index : 0;
        const entry = toolBuilders.get(idx) ?? {
          id: part.id || `${idPrefix}-${Date.now()}-${idx}`,
          name: '',
          rawArgs: ''
        };
        if (part.id) entry.id = part.id;
        if (part.function?.name) entry.name += part.function.name;
        if (part.function?.arguments) entry.rawArgs += part.function.arguments;
        toolBuilders.set(idx, entry);
      }
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        processLine(line);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const line of buffer.split(/\r?\n/)) {
        processLine(line);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const toolCalls: ToolCall[] = Array.from(toolBuilders.entries())
    .sort(([a], [b]) => a - b)
    .map(([, entry]) => entry)
    .filter((entry) => entry.name.trim().length > 0)
    .map((entry) => ({
      id: entry.id,
      name: entry.name.trim(),
      args: safeParseJsonObject(entry.rawArgs)
    }));

  const response: LLMResponse = {
    text: text.trim(),
    toolCalls
  };
  if (reasoningText.trim()) {
    response.reasoningText = reasoningText.trim();
  }
  return response;
}

function safeParseJsonObject(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

async function safeReadErrorText(response: Response): Promise<string> {
  try {
    const text = await response.text();
    return text.slice(0, 400);
  } catch {
    return response.statusText || 'Unknown error';
  }
}
