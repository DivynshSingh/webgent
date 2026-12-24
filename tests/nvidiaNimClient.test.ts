import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('webextension-polyfill', () => ({
  default: {
    storage: { local: { get: vi.fn(), set: vi.fn() } }
  }
}));

import {
  normalizeNimInvokeUrl,
  NvidiaNimClient
} from '../src/background/llm/nvidiaNimClient.js';
import type { ToolDefinition } from '../src/background/llm/types.js';
import type { AgentSettings } from '../src/shared/types.js';

const sampleTools: ToolDefinition[] = [
  {
    name: 'scan_page',
    description: 'Scan the active page DOM',
    parameters: {
      type: 'object',
      properties: {
        tabId: { type: 'integer', description: 'Optional tab ID' }
      }
    }
  }
];

function makeSettings(overrides: Partial<AgentSettings> = {}): AgentSettings {
  return {
    provider: 'nvidia-nim',
    invokeUrl: 'https://integrate.api.nvidia.com/v1/chat/completions',
    model: 'thinkingmachines/inkling-2-mini',
    apiKey: 'nvapi-test-key',
    maxSteps: 10,
    maxCrawlPages: 5,
    temperature: 1,
    topP: 1,
    maxTokens: 1024,
    stream: false,
    reasoningEffort: 'high',
    hoverExpand: false,
    crtSize: 72,
    showSteps: true,
    ...overrides
  };
}

describe('NvidiaNimClient', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('normalizes NIM invoke URLs cleanly', () => {
    expect(normalizeNimInvokeUrl('')).toBe(
      'https://integrate.api.nvidia.com/v1/chat/completions'
    );
    expect(normalizeNimInvokeUrl('https://integrate.api.nvidia.com/v1/')).toBe(
      'https://integrate.api.nvidia.com/v1/chat/completions'
    );
    expect(
      normalizeNimInvokeUrl('https://integrate.api.nvidia.com/v1/chat/completions')
    ).toBe('https://integrate.api.nvidia.com/v1/chat/completions');
  });

  it('sends NVIDIA NIM JSON payload with reasoning_effort and parses tool_calls', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: null,
                reasoning_content: 'Need to inspect tab 3.',
                tool_calls: [
                  {
                    id: 'call_nim_1',
                    function: { name: 'scan_page', arguments: '{"tabId":3}' }
                  }
                ]
              }
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const client = new NvidiaNimClient();
    const res = await client.infer({
      settings: makeSettings({ stream: false }),
      systemPrompt: 'System',
      messages: [{ role: 'user', text: 'Scan tab 3' }],
      tools: sampleTools
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://integrate.api.nvidia.com/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer nvapi-test-key'
    );
    expect((init.headers as Record<string, string>).Accept).toBe('application/json');

    const sentBody = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(sentBody.model).toBe('thinkingmachines/inkling-2-mini');
    expect(sentBody.reasoning_effort).toBe('high');
    expect(sentBody.stream).toBe(false);
    expect(sentBody.top_p).toBe(1);
    expect(sentBody.max_tokens).toBe(1024);

    expect(res.reasoningText).toBe('Need to inspect tab 3.');
    expect(res.toolCalls).toEqual([
      { id: 'call_nim_1', name: 'scan_page', args: { tabId: 3 } }
    ]);
  });

  it('parses SSE streaming chunks (content, reasoning_content, and fragmented tool_calls)', async () => {
    const encoder = new TextEncoder();
    const sseChunks = [
      'data: {"choices":[{"delta":{"reasoning_content":"Thinking..."}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"Let me "}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"check.","tool_calls":[{"index":0,"id":"tc_1","function":{"name":"scan_page","arguments":"{\\"tab"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"Id\\":5}"}}]}}]}\n\n',
      'data: [DONE]\n\n'
    ];

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of sseChunks) {
          controller.enqueue(encoder.encode(chunk));
        }
        controller.close();
      }
    });

    const fetchMock = vi.fn(async () =>
      new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' }
      })
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const deltas: string[] = [];
    const client = new NvidiaNimClient();
    const res = await client.infer({
      settings: makeSettings({ stream: true }),
      systemPrompt: 'System',
      messages: [{ role: 'user', text: 'Scan tab 5' }],
      tools: sampleTools,
      callbacks: {
        onTextDelta: (d) => deltas.push(d)
      }
    });

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Accept).toBe('text/event-stream');
    expect(deltas.join('')).toBe('Let me check.');
    expect(res.text).toBe('Let me check.');
    expect(res.reasoningText).toBe('Thinking...');
    expect(res.toolCalls).toEqual([
      { id: 'tc_1', name: 'scan_page', args: { tabId: 5 } }
    ]);
  });
});
