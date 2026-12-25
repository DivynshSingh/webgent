import {
  countWords,
  formatTimeHms,
  sanitizeJsonValue,
  sanitizeUnpairedSurrogates
} from '../../shared/time.js';
import type { LlmApiRequestLog, LlmApiResponseLog } from '../../shared/types.js';
import type {
  AgentTurnMessage,
  LLMInferenceCallbacks,
  LLMResponse,
  ToolCall,
  ToolDefinition
} from './types.js';

export class LLMRequestError extends Error {
  readonly providerName: string;
  readonly status?: number;
  readonly reqLog?: LlmApiRequestLog;
  readonly respLog?: LlmApiResponseLog;

  constructor(
    message: string,
    meta: {
      providerName: string;
      status?: number;
      reqLog?: LlmApiRequestLog;
      respLog?: LlmApiResponseLog;
    }
  ) {
    super(message);
    this.name = 'LLMRequestError';
    this.providerName = meta.providerName;
    if (meta.status !== undefined) this.status = meta.status;
    if (meta.reqLog) this.reqLog = meta.reqLog;
    if (meta.respLog) this.respLog = meta.respLog;
  }
}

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
  const out: Array<Record<string, unknown>> = [
    { role: 'system', content: sanitizeUnpairedSurrogates(systemPrompt) }
  ];

  // Track open assistant tool_call_ids so interrupted/rolled-back turns never leave
  // orphaned tool messages or unresponded assistant tool_calls rejected with HTTP 400.
  let openToolIds: Set<string> | null = null;
  let lastAssistantEntry: Record<string, unknown> | null = null;

  const closeDanglingToolCalls = () => {
    if (openToolIds && openToolIds.size > 0 && lastAssistantEntry) {
      for (const missingId of openToolIds) {
        out.push({
          role: 'tool',
          tool_call_id: missingId,
          content: '[Tool execution rolled back or interrupted]'
        });
      }
    }
    openToolIds = null;
    lastAssistantEntry = null;
  };

  for (const msg of messages) {
    if (msg.role === 'user') {
      closeDanglingToolCalls();
      out.push({ role: 'user', content: sanitizeUnpairedSurrogates(msg.text) });
    } else if (msg.role === 'assistant') {
      closeDanglingToolCalls();
      const safeText = sanitizeUnpairedSurrogates(msg.text);
      const entry: Record<string, unknown> = {
        role: 'assistant',
        content: safeText || null
      };
      if (msg.toolCalls.length > 0) {
        openToolIds = new Set(msg.toolCalls.map((tc) => tc.id));
        lastAssistantEntry = entry;
        entry.tool_calls = msg.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: JSON.stringify(sanitizeJsonValue(tc.args))
          }
        }));
      }
      out.push(entry);
    } else {
      if (!openToolIds || !openToolIds.has(msg.toolCallId)) {
        continue;
      }
      openToolIds.delete(msg.toolCallId);
      out.push({
        role: 'tool',
        tool_call_id: msg.toolCallId,
        content: sanitizeUnpairedSurrogates(msg.content)
      });
      if (openToolIds.size === 0) {
        openToolIds = null;
        lastAssistantEntry = null;
      }
    }
  }

  closeDanglingToolCalls();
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

  const sentMs = Date.now();
  const sanitizedReqData: Record<string, unknown> = {
    invokeUrl: opts.invokeUrl,
    model: opts.payload.model,
    stream: opts.stream,
    max_tokens: opts.payload.max_tokens,
    messages: opts.payload.messages,
    tools: Array.isArray(opts.payload.tools)
      ? opts.payload.tools.map((t) => {
          const fn = (t as { function?: { name?: string } })?.function;
          return fn?.name ?? 'tool';
        })
      : []
  };
  const reqLog: LlmApiRequestLog = {
    sentAt: new Date(sentMs).toISOString(),
    timestamp: sentMs,
    time: formatTimeHms(sentMs),
    wordCount: countWords(sanitizedReqData),
    data: sanitizedReqData
  };

  let response: Response;
  try {
    response = await fetch(opts.invokeUrl, fetchInit);
  } catch (err) {
    const receivedMs = Date.now();
    const errMessage = err instanceof Error ? err.message : String(err);
    const respData: Record<string, unknown> = { error: errMessage };
    throw new LLMRequestError(`${opts.providerName} network error: ${errMessage}`, {
      providerName: opts.providerName,
      reqLog,
      respLog: {
        receivedAt: new Date(receivedMs).toISOString(),
        timestamp: receivedMs,
        time: formatTimeHms(receivedMs),
        wordCount: countWords(respData),
        data: respData
      }
    });
  }

  if (!response.ok) {
    const errText = await safeReadErrorText(response);
    const receivedMs = Date.now();
    const respData: Record<string, unknown> = {
      status: response.status,
      error: errText
    };
    throw new LLMRequestError(
      `${opts.providerName} API error (${response.status}): ${errText}`,
      {
        providerName: opts.providerName,
        status: response.status,
        reqLog,
        respLog: {
          receivedAt: new Date(receivedMs).toISOString(),
          timestamp: receivedMs,
          time: formatTimeHms(receivedMs),
          wordCount: countWords(respData),
          data: respData
        }
      }
    );
  }

  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  const parsed =
    opts.stream && response.body && !contentType.includes('application/json')
      ? await parseSseStream(response.body, opts.idPrefix, opts.callbacks)
      : parseJsonResponse(
          (await response.json()) as ChatCompletionNonStreamResponse,
          opts.idPrefix
        );

  const receivedMs = Date.now();
  const respData: Record<string, unknown> = {
    text: parsed.text,
    ...(parsed.reasoningText ? { reasoningText: parsed.reasoningText } : {}),
    toolCalls: parsed.toolCalls
  };
  parsed.telemetry = {
    req: reqLog,
    resp: {
      receivedAt: new Date(receivedMs).toISOString(),
      timestamp: receivedMs,
      time: formatTimeHms(receivedMs),
      wordCount: countWords(respData),
      data: respData
    }
  };
  return parsed;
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
