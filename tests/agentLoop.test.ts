import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const localMemory = new Map<string, unknown>();
  const tabs = new Map<
    number,
    { id: number; windowId: number; url: string; title: string; status: string; active: boolean }
  >();
  return {
    localMemory,
    tabs,
    sendToTabMessages: [] as Array<{ tabId: number; type: string }>
  };
});

vi.mock('webextension-polyfill', () => ({
  default: {
    storage: {
      local: {
        get: vi.fn(async (keys: string | string[]) => {
          if (Array.isArray(keys)) {
            const out: Record<string, unknown> = {};
            for (const k of keys) out[k] = mocks.localMemory.get(k);
            return out;
          }
          return { [keys]: mocks.localMemory.get(keys) };
        }),
        set: vi.fn(async (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) {
            mocks.localMemory.set(k, structuredClone(v));
          }
        }),
        remove: vi.fn(async (keys: string | string[]) => {
          const list = Array.isArray(keys) ? keys : [keys];
          for (const k of list) mocks.localMemory.delete(k);
        })
      }
    },
    tabs: {
      query: vi.fn(async () => Array.from(mocks.tabs.values())),
      get: vi.fn(async (id: number) => mocks.tabs.get(id)),
      sendMessage: vi.fn(async (tabId: number, msg: { type: string; css?: string }) => {
        mocks.sendToTabMessages.push({ tabId, type: msg.type });
        const t = mocks.tabs.get(tabId);
        if (msg.type === 'PING') return { ok: true };
        if (msg.type === 'SCAN_DOM') {
          return {
            ok: true,
            graph: {
              scanId: 's-1',
              url: t?.url ?? '',
              canonicalUrl: t?.url ?? '',
              title: t?.title ?? '',
              capturedAt: Date.now(),
              viewport: {
                width: 1280,
                height: 800,
                scrollX: 0,
                scrollY: 0,
                scrollWidth: 1280,
                scrollHeight: 1000,
                scrollProgressPct: 0
              },
              stats: {
                totalElementsScanned: 15,
                keptNodes: 4,
                excludedCanvasCount: 1,
                interactiveCount: 1,
                linkCount: 0,
                truncated: false
              },
              nodes: [
                {
                  id: 1,
                  parentId: null,
                  tag: 'main',
                  role: 'main',
                  text: '',
                  interactive: false,
                  visible: true,
                  depth: 0
                },
                {
                  id: 2,
                  parentId: 1,
                  tag: 'p',
                  role: 'p',
                  text: 'Webgent uses DOM traversal only and excludes canvas elements.',
                  interactive: false,
                  visible: true,
                  depth: 1
                }
              ],
              links: [],
              contentBlocks: [
                {
                  nodeId: 2,
                  tag: 'p',
                  section: 'Overview',
                  text: 'Webgent uses DOM traversal only and excludes canvas elements.'
                }
              ]
            }
          };
        }
        if (msg.type === 'APPLY_PAGE_STYLE') {
          return {
            ok: true,
            message: 'Applied page style "dark-theme".',
            targetSelector: 'style[data-webgent-style-id="dark-theme"]',
            beforeHtml: '<html><head></head><body><p>Light</p></body></html>',
            afterHtml:
              '<html><head><style data-webgent-style-id="dark-theme">body{background:#111}</style></head><body><p>Light</p></body></html>'
          };
        }
        return { ok: true };
      }),
      onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
      onRemoved: { addListener: vi.fn(), removeListener: vi.fn() }
    },
    scripting: { executeScript: vi.fn(async () => []) }
  }
}));

import { AgentCoordinator } from '../src/background/agent/agentLoop.js';
import { StateGraphStore } from '../src/background/graph/stateGraphStore.js';
import { NvidiaNimClient } from '../src/background/llm/nvidiaNimClient.js';
import { SessionStore } from '../src/background/sessions/sessionStore.js';
import { SkillStore } from '../src/background/skills/skillStore.js';
import { saveSettings } from '../src/background/storage/settingsStore.js';
import { TabManager } from '../src/background/tabs/tabManager.js';

describe('AgentCoordinator adaptive loop, dynamic planning, skills & traces', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    mocks.localMemory.clear();
    mocks.tabs.clear();
    mocks.sendToTabMessages.length = 0;
    mocks.tabs.set(7, {
      id: 7,
      windowId: 1,
      url: 'https://example.org/docs',
      title: 'Docs',
      status: 'complete',
      active: true
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('answers simple queries directly in 1 step without unnecessary planning round-trips', async () => {
    await saveSettings({
      provider: 'nvidia-nim',
      invokeUrl: 'https://integrate.api.nvidia.com/v1/chat/completions',
      model: 'thinkingmachines/inkling-2-mini',
      apiKey: 'super-secret-api-key',
      maxSteps: 8,
      maxCrawlPages: 5,
      temperature: 1,
      topP: 1,
      maxTokens: 2048,
      stream: false,
      reasoningEffort: 'high',
      hoverExpand: false,
      crtSize: 72,
      showSteps: true
    });

    const fetchMock = vi.fn(async () =>
      jsonResponse({ content: 'This page explains DOM-only traversal excluding canvas.' })
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const store = new StateGraphStore();
    const sessionStore = new SessionStore();
    const skillStore = new SkillStore();
    const tabManager = new TabManager(store, sessionStore);
    await tabManager.setTabShared(7, true);
    const coordinator = new AgentCoordinator(
      store,
      tabManager,
      new NvidiaNimClient(),
      sessionStore,
      skillStore
    );

    await coordinator.runTask('What is this page about?', {
      id: 7,
      windowId: 1,
      url: 'https://example.org/docs'
    });

    await vi.waitFor(async () => {
      const snap = await coordinator.getUiSnapshot('https://example.org/docs');
      expect(snap.runState.running).toBe(false);
      expect(snap.messages.some((m) => m.role === 'assistant')).toBe(true);
    });

    // Only 1 LLM call needed for direct answer
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const snap = await coordinator.getUiSnapshot('https://example.org/docs');
    const msg = snap.messages.find((m) => m.role === 'assistant');
    expect(msg?.steps).toHaveLength(1);
    expect(msg?.steps?.[0]?.title).toBe('Direct response');
    expect(msg?.tip).toBeUndefined();
  });

  it('dynamically updates/decomposes plan when needed, logs HTML before/after, and offers skill promotion tip', async () => {
    await saveSettings({
      provider: 'nvidia-nim',
      invokeUrl: 'https://integrate.api.nvidia.com/v1/chat/completions',
      model: 'thinkingmachines/inkling-2-mini',
      apiKey: 'super-secret-api-key',
      maxSteps: 8,
      maxCrawlPages: 5,
      temperature: 1,
      topP: 1,
      maxTokens: 2048,
      stream: false,
      reasoningEffort: 'high',
      hoverExpand: false,
      crtSize: 72,
      showSteps: true
    });

    let callNum = 0;
    globalThis.fetch = vi.fn(async () => {
      callNum += 1;

      if (callNum === 1) {
        return jsonResponse({
          tool_calls: [
            {
              id: 'tc-plan',
              function: {
                name: 'update_plan',
                arguments: JSON.stringify({
                  steps: [
                    {
                      title: 'Theme and save docs',
                      goal: 'Apply dark theme and save notes',
                      successCriteria: 'Dark CSS applied and knowledge stored'
                    }
                  ]
                })
              }
            }
          ]
        });
      }

      if (callNum === 2) {
        return jsonResponse({
          tool_calls: [
            {
              id: 'tc-decomp',
              function: {
                name: 'decompose_step',
                arguments: JSON.stringify({
                  reason: 'Split styling and knowledge storage',
                  substeps: [
                    { title: 'Apply dark CSS', goal: 'Inject CSS' },
                    { title: 'Save knowledge', goal: 'Persist summary' }
                  ]
                })
              }
            }
          ]
        });
      }

      if (callNum === 3) {
        return jsonResponse({
          tool_calls: [
            {
              id: 'tc-style',
              function: {
                name: 'apply_page_style',
                arguments: JSON.stringify({
                  css: 'body { background: #111; color: #eee; }',
                  styleId: 'dark-theme'
                })
              }
            },
            {
              id: 'tc-save',
              function: {
                name: 'save_page_knowledge',
                arguments: JSON.stringify({
                  url: 'https://example.org/docs',
                  title: 'Docs',
                  summary: 'Explains DOM-only traversal excluding canvas.',
                  keyFacts: ['Excludes <canvas>']
                })
              }
            }
          ]
        });
      }

      return jsonResponse({
        content: 'Added dark theme to Docs and recorded page knowledge.'
      });
    }) as unknown as typeof fetch;

    const store = new StateGraphStore();
    const sessionStore = new SessionStore();
    const skillStore = new SkillStore();
    const tabManager = new TabManager(store, sessionStore);
    await tabManager.setTabShared(7, true);
    const coordinator = new AgentCoordinator(
      store,
      tabManager,
      new NvidiaNimClient(),
      sessionStore,
      skillStore
    );

    const startSnap = await coordinator.runTask('Add dark theme and summarize this page', {
      id: 7,
      windowId: 1,
      url: 'https://example.org/docs'
    });

    expect(startSnap.settings.configured).toBe(true);
    expect(JSON.stringify(startSnap)).not.toContain('super-secret-api-key');

    await vi.waitFor(async () => {
      const snap = await coordinator.getUiSnapshot('https://example.org/docs');
      expect(snap.runState.running).toBe(false);
      expect(snap.messages.some((m) => m.role === 'assistant')).toBe(true);
    });

    const finalSnap = await coordinator.getUiSnapshot('https://example.org/docs');
    expect(finalSnap.currentPageKnowledgeCount).toBe(1);
    expect(finalSnap.planTree[0]?.subtasks).toHaveLength(2);

    const assistantMsg = finalSnap.messages.find((m) => m.role === 'assistant')!;
    expect(assistantMsg.steps?.length).toBeGreaterThanOrEqual(4);

    // Proposed skill tip attached at end of message
    expect(assistantMsg.tip?.kind).toBe('promote_skill');
    expect(assistantMsg.tip?.status).toBe('pending');

    // User approves the tip -> promoted to available reusable skills
    const afterApprove = await coordinator.respondToSkillTip(
      assistantMsg.id,
      assistantMsg.tip!.skillId,
      'accept'
    );
    expect(
      afterApprove.skills?.some(
        (s) => s.id === assistantMsg.tip!.skillId && s.status === 'approved'
      )
    ).toBe(true);

    const archive = await sessionStore.exportArchive(finalSnap.activeSessionId);
    const session = archive.sessions[0]!;
    expect(session.pageContexts).toHaveLength(1);
    expect(session.pageContexts[0]?.simplifiedDom).toContain('DOM_TREE:');
    expect(session.pageContexts[0]?.simplifiedDom).not.toContain('<html>');

    expect(session.traceLog[0]?.kind).toBe('user_message');
    expect(session.traceLog[0]?.text).toBe('Add dark theme and summarize this page');

    const actionTraces = session.traceLog.filter((t) => t.kind === 'agent_action');
    expect(actionTraces.length).toBe(4);
    expect(
      actionTraces.some((t) =>
        t.toolCalls?.some((tc) => tc.name === 'apply_page_style' && !tc.isError)
      )
    ).toBe(true);
    expect(actionTraces[actionTraces.length - 1]?.output).toContain(
      'Added dark theme to Docs'
    );
  });

  it('defaults new sessions to 0 shared tabs and refuses to read or leak unshared tab contents to LLM', async () => {
    await saveSettings({
      provider: 'nvidia-nim',
      invokeUrl: 'https://integrate.api.nvidia.com/v1/chat/completions',
      model: 'thinkingmachines/inkling-2-mini',
      apiKey: 'super-secret-api-key',
      maxSteps: 8,
      maxCrawlPages: 5,
      temperature: 1,
      topP: 1,
      maxTokens: 2048,
      stream: false,
      reasoningEffort: 'high',
      hoverExpand: false,
      crtSize: 72,
      showSteps: true
    });

    mocks.tabs.set(7, {
      id: 7,
      windowId: 1,
      url: 'https://bank.private.example/account-balance',
      title: 'Private Checking Account',
      status: 'complete',
      active: true
    });

    const fetchPayloads: string[] = [];
    globalThis.fetch = vi.fn(async (_url, init) => {
      fetchPayloads.push(String(init?.body ?? ''));
      return jsonResponse({
        content: 'No tabs are currently shared. Share a tab in Menu -> Settings -> Tab Sharing.'
      });
    }) as unknown as typeof fetch;

    const store = new StateGraphStore();
    const sessionStore = new SessionStore();
    const skillStore = new SkillStore();
    const tabManager = new TabManager(store, sessionStore);
    const coordinator = new AgentCoordinator(
      store,
      tabManager,
      new NvidiaNimClient(),
      sessionStore,
      skillStore
    );

    const initialSnap = await coordinator.getUiSnapshot('https://bank.private.example/account-balance');
    expect(initialSnap.sharedTabCount).toBe(0);
    expect(initialSnap.excludedTabCount).toBe(1);

    await coordinator.runTask('What is on my current page?', {
      id: 7,
      windowId: 1,
      url: 'https://bank.private.example/account-balance'
    });

    await vi.waitFor(async () => {
      const snap = await coordinator.getUiSnapshot('https://bank.private.example/account-balance');
      expect(snap.runState.running).toBe(false);
      expect(snap.messages.some((m) => m.role === 'assistant')).toBe(true);
    });

    // Zero DOM scans or page scripts were triggered on the unshared tab (only card UI sync)
    expect(mocks.sendToTabMessages.every((m) => m.type === 'UI_STATE_SYNC')).toBe(true);
    expect(
      mocks.sendToTabMessages.some((m) => m.type === 'SCAN_DOM' || m.type === 'PING')
    ).toBe(false);
    // Unshared URL, title, and DOM content never leaked to LLM
    const joinedPayloads = fetchPayloads.join('\n');
    expect(joinedPayloads).not.toContain('bank.private.example');
    expect(joinedPayloads).not.toContain('Private Checking Account');
    expect(joinedPayloads).not.toContain('Webgent uses DOM traversal only');

    // Granting permission in Session 1 works, creating Session 2 resets sharedTabCount to 0,
    // and switching back restores Session 1's isolated allowlist
    const s1Id = initialSnap.activeSessionId;
    await tabManager.setTabShared(7, true);
    expect((await coordinator.getUiSnapshot()).sharedTabCount).toBe(1);

    const newSessionSnap = await coordinator.createNewSession('Fresh Private Session');
    expect(newSessionSnap.sharedTabCount).toBe(0);
    expect(newSessionSnap.excludedTabCount).toBe(1);
    expect((await tabManager.getTabSharingList({ skipSync: true })).tabs[0]?.shared).toBe(false);

    const restoredSnap = await coordinator.switchSession(s1Id);
    expect(restoredSnap.sharedTabCount).toBe(1);
    expect((await tabManager.getTabSharingList({ skipSync: true })).tabs[0]?.shared).toBe(true);
  });
});

function jsonResponse(message: {
  content?: string | null;
  tool_calls?: Array<{
    id: string;
    function: { name: string; arguments: string };
  }>;
}): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: message.content ?? null, ...message } }]
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}
