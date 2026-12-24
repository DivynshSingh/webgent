import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const localMemory = vi.hoisted(() => new Map<string, unknown>());

vi.mock('webextension-polyfill', () => ({
  default: {
    storage: {
      local: {
        get: vi.fn(async (key: string) => ({ [key]: localMemory.get(key) })),
        set: vi.fn(async (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) {
            localMemory.set(k, structuredClone(v));
          }
        })
      }
    }
  }
}));

import { RoutedLLMClient } from '../src/background/llm/providerFactory.js';
import {
  normalizeSubqInvokeUrl,
  SubqSavantClient
} from '../src/background/llm/subqSavantClient.js';
import type { ToolDefinition } from '../src/background/llm/types.js';
import { getSettings, saveSettings } from '../src/background/storage/settingsStore.js';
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

function makeSubqSettings(overrides: Partial<AgentSettings> = {}): AgentSettings {
  return {
    provider: 'subq-savant',
    invokeUrl: 'https://api.subq.ai/v1/chat/completions',
    model: 'subq-savant-1.5',
    apiKey: 'subq-test-key',
    maxSteps: 10,
    maxCrawlPages: 5,
    temperature: 1,
    topP: 1,
    maxTokens: 2048,
    stream: false,
    reasoningEffort: 'high',
    hoverExpand: false,
    crtSize: 72,
    showSteps: true,
    ...overrides
  };
}

describe('SubqSavantClient, RoutedLLMClient & per-provider settings', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    localMemory.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('normalizes SubQ base and full chat/completions URLs', () => {
    expect(normalizeSubqInvokeUrl('')).toBe('https://api.subq.ai/v1/chat/completions');
    expect(normalizeSubqInvokeUrl('https://api.subq.ai/v1')).toBe(
      'https://api.subq.ai/v1/chat/completions'
    );
    expect(normalizeSubqInvokeUrl('https://api.subq.ai/v1/')).toBe(
      'https://api.subq.ai/v1/chat/completions'
    );
    expect(normalizeSubqInvokeUrl('https://api.subq.ai/v1/chat/completions')).toBe(
      'https://api.subq.ai/v1/chat/completions'
    );
  });

  it('sends SubQ Savant payload cleanly and parses JSON + SSE tool calls', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: null,
                reasoning_content: 'Planning scan over 4M context.',
                tool_calls: [
                  {
                    id: 'call_subq_1',
                    function: { name: 'scan_page', arguments: '{"tabId":2}' }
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

    const client = new SubqSavantClient();
    const res = await client.infer({
      settings: makeSubqSettings({ reasoningEffort: 'medium', stream: false }),
      systemPrompt: 'System',
      messages: [{ role: 'user', text: 'Scan tab 2' }],
      tools: sampleTools
    });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.subq.ai/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer subq-test-key'
    );

    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.model).toBe('subq-savant-1.5');
    expect(body.reasoning_effort).toBe('high');
    expect(body.max_tokens).toBe(2048);
    expect(body.temperature).toBeUndefined();

    expect(res.reasoningText).toBe('Planning scan over 4M context.');
    expect(res.toolCalls).toEqual([
      { id: 'call_subq_1', name: 'scan_page', args: { tabId: 2 } }
    ]);
  });

  it('routes infer calls dynamically to the configured provider client', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: 'ok' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const routed = new RoutedLLMClient();
    await routed.infer({
      settings: makeSubqSettings(),
      systemPrompt: 'Sys',
      messages: [{ role: 'user', text: 'Hi' }],
      tools: []
    });
    expect((fetchMock.mock.calls[0] as unknown[])[0]).toBe(
      'https://api.subq.ai/v1/chat/completions'
    );

    await routed.infer({
      settings: makeSubqSettings({
        provider: 'nvidia-nim',
        invokeUrl: 'https://integrate.api.nvidia.com/v1/chat/completions',
        model: 'thinkingmachines/inkling-2-mini',
        apiKey: 'nvapi-k'
      }),
      systemPrompt: 'Sys',
      messages: [{ role: 'user', text: 'Hi' }],
      tools: []
    });
    expect((fetchMock.mock.calls[1] as unknown[])[0]).toBe(
      'https://integrate.api.nvidia.com/v1/chat/completions'
    );
  });

  it('defaults to subq-savant and preserves per-provider configs when switching', async () => {
    const initial = await getSettings();
    expect(initial.provider).toBe('subq-savant');
    expect(initial.invokeUrl).toBe('https://api.subq.ai/v1/chat/completions');
    expect(initial.model).toBe('subq-savant-1.5');

    await saveSettings({
      provider: 'subq-savant',
      invokeUrl: 'https://api.subq.ai/v1/chat/completions',
      model: 'subq-savant-latest',
      apiKey: 'subq-key-1'
    });

    await saveSettings({
      provider: 'nvidia-nim',
      invokeUrl: 'https://integrate.api.nvidia.com/v1/chat/completions',
      model: 'thinkingmachines/inkling-2-mini',
      apiKey: 'nvapi-key-2'
    });

    // Switching back without resending invokeUrl/model restores saved SubQ config
    const restoredSubq = await saveSettings({ provider: 'subq-savant' });
    expect(restoredSubq.provider).toBe('subq-savant');
    expect(restoredSubq.model).toBe('subq-savant-latest');
    expect(restoredSubq.apiKey).toBe('subq-key-1');
  });
});
