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
    nextCreatedId: 200,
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
      create: vi.fn(async (props: { url: string; active?: boolean; windowId?: number }) => {
        const id = mocks.nextCreatedId++;
        const created = {
          id,
          windowId: props.windowId ?? 1,
          url: props.url,
          title: 'Search Results',
          status: 'complete',
          active: Boolean(props.active)
        };
        mocks.tabs.set(id, created);
        return created;
      }),
      remove: vi.fn(async (tabId: number) => {
        mocks.tabs.delete(tabId);
      }),
      group: vi.fn(async (opts: { groupId?: number }) => opts.groupId ?? 888),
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
                  text: t?.url.includes('google.com/search')
                    ? 'FPV Motor 2207 $12.99 ESC 45A $28.50 Frame $19.99'
                    : 'Webgent uses DOM traversal only and excludes canvas elements.'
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
import { ToolSuggestionStore } from '../src/background/skills/toolSuggestionStore.js';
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
    const hmsRegex = /^\d{2}:\d{2}:\d{2}$/;
    expect(assistantMsg.steps?.length).toBeGreaterThanOrEqual(4);
    expect(assistantMsg.time).toMatch(hmsRegex);
    expect(assistantMsg.startedAt).toMatch(hmsRegex);
    expect(assistantMsg.endedAt).toMatch(hmsRegex);
    expect(typeof assistantMsg.durationMs).toBe('number');
    expect(assistantMsg.steps?.[0]?.startedAt).toMatch(hmsRegex);
    expect(assistantMsg.steps?.[0]?.endedAt).toMatch(hmsRegex);

    // Proposed skill tip attached at end of message
    expect(assistantMsg.tip?.kind).toBe('promote_skill');
    expect(assistantMsg.tip?.status).toBe('pending');
    if (assistantMsg.tip?.kind !== 'promote_skill') {
      throw new Error('Expected promote_skill tip');
    }
    const skillId = assistantMsg.tip.skillId;

    // User approves the tip -> promoted to available reusable skills
    const afterApprove = await coordinator.respondToSkillTip(
      assistantMsg.id,
      skillId,
      'accept'
    );
    expect(
      afterApprove.skills?.some(
        (s) => s.id === skillId && s.status === 'approved'
      )
    ).toBe(true);

    const archive = await sessionStore.exportArchive(finalSnap.activeSessionId);
    const session = archive.sessions[0]!;
    expect(session.pageContexts).toHaveLength(1);
    expect(session.pageContexts[0]?.simplifiedDom).toContain('DOM_TREE:');
    expect(session.pageContexts[0]?.simplifiedDom).not.toContain('<html>');

    expect(session.traceLog[0]?.kind).toBe('user_message');
    expect(session.traceLog[0]?.time).toMatch(hmsRegex);
    expect(session.traceLog[0]?.text).toBe('Add dark theme and summarize this page');

    const actionTraces = session.traceLog.filter((t) => t.kind === 'agent_action');
    expect(actionTraces.length).toBeGreaterThanOrEqual(4);
    expect(actionTraces[0]?.startedAt).toMatch(hmsRegex);
    expect(actionTraces[0]?.endedAt).toMatch(hmsRegex);
    expect(actionTraces[0]?.pageScan?.startedAt).toMatch(hmsRegex);
    expect(actionTraces[0]?.pageScan?.endedAt).toMatch(hmsRegex);
    expect(actionTraces[0]?.llm?.startedAt).toMatch(hmsRegex);
    expect(actionTraces[0]?.llm?.endedAt).toMatch(hmsRegex);

    const styleCall = actionTraces
      .flatMap((t) => t.toolCalls ?? [])
      .find((tc) => tc.name === 'apply_page_style');
    expect(styleCall?.isError).toBeUndefined();
    expect(styleCall?.startedAt).toMatch(hmsRegex);
    expect(styleCall?.endedAt).toMatch(hmsRegex);
    expect(typeof styleCall?.durationMs).toBe('number');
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

  it('opens a new search tab via open_tab + regex extract_page_data + close_tab even when 0 user tabs are shared', async () => {
    await saveSettings({
      provider: 'subq-savant',
      invokeUrl: 'https://api.subq.ai/v1/chat/completions',
      model: 'subq-savant-1.5',
      apiKey: 'subq-test-key',
      maxSteps: 16,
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

    mocks.nextCreatedId = 200;
    let callIdx = 0;
    globalThis.fetch = vi.fn(async () => {
      callIdx += 1;
      if (callIdx === 1) {
        return jsonResponse({
          tool_calls: [
            {
              id: 'tc-open',
              function: {
                name: 'open_tab',
                arguments: JSON.stringify({ query: 'cheapest hobby fpv drone parts', keepOpen: true })
              }
            }
          ]
        });
      }
      if (callIdx === 2) {
        return jsonResponse({
          tool_calls: [
            {
              id: 'tc-regex',
              function: {
                name: 'extract_page_data',
                arguments: JSON.stringify({
                  tabId: 200,
                  pattern: '\\$\\d+(?:\\.\\d{2})?',
                  target: 'text'
                })
              }
            }
          ]
        });
      }
      if (callIdx === 3) {
        return jsonResponse({
          tool_calls: [
            {
              id: 'tc-close',
              function: {
                name: 'close_tab',
                arguments: JSON.stringify({ tabId: 200 })
              }
            }
          ]
        });
      }
      return jsonResponse({
        content: 'Found FPV prices: Motor $12.99, Frame $19.99, ESC $28.50.'
      });
    }) as unknown as typeof fetch;

    const store = new StateGraphStore();
    const sessionStore = new SessionStore();
    const skillStore = new SkillStore();
    const tabManager = new TabManager(store, sessionStore);
    // Notice: 0 shared user tabs
    const coordinator = new AgentCoordinator(
      store,
      tabManager,
      new NvidiaNimClient(),
      sessionStore,
      skillStore
    );

    await coordinator.runTask('Find cheapest hobby FPV drone parts', {
      id: 7,
      windowId: 1,
      url: 'https://example.com/private'
    });

    await vi.waitFor(async () => {
      const snap = await coordinator.getUiSnapshot('https://example.com/private', 7);
      expect(snap.runState.running).toBe(false);
      expect(snap.messages.some((m) => m.role === 'assistant')).toBe(true);
    });

    const finalSnap = await coordinator.getUiSnapshot('https://example.com/private', 7);
    const assistant = finalSnap.messages.find((m) => m.role === 'assistant')!;
    expect(assistant.text).toContain('$12.99');
    expect(assistant.steps?.map((s) => s.toolName)).toEqual([
      'open_tab',
      'extract_page_data',
      'close_tab'
    ]);
    // Temporary managed tab was closed cleanly by close_tab
    expect(mocks.tabs.has(200)).toBe(false);
  });

  it('rolls back noisy intermediate turns on complete_step, pauses cleanly on ask_user, and resumes on next turn', async () => {
    await saveSettings({
      provider: 'subq-savant',
      invokeUrl: 'https://api.subq.ai/v1/chat/completions',
      model: 'subq-savant-1.5',
      apiKey: 'subq-test-key',
      maxSteps: 16,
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

    const requestBodies: string[] = [];
    let callIdx = 0;
    globalThis.fetch = vi.fn(async (_url, init) => {
      callIdx += 1;
      requestBodies.push(String(init?.body ?? ''));

      if (callIdx === 1) {
        return jsonResponse({
          tool_calls: [
            {
              id: 'tc-plan',
              function: {
                name: 'update_plan',
                arguments: JSON.stringify({
                  steps: [
                    { title: 'Scan form', goal: 'Inspect fields', successCriteria: 'Fields listed' },
                    { title: 'Fill fields', goal: 'Enter answers', successCriteria: 'All fields edited' }
                  ]
                })
              }
            }
          ]
        });
      }
      if (callIdx === 2) {
        return jsonResponse({
          tool_calls: [
            {
              id: 'tc-scan',
              function: { name: 'scan_page', arguments: JSON.stringify({}) }
            }
          ]
        });
      }
      if (callIdx === 3) {
        return jsonResponse({
          tool_calls: [
            {
              id: 'tc-done',
              function: {
                name: 'complete_step',
                arguments: JSON.stringify({
                  conclusion: 'Form needs Name (#10) and Email (#13).'
                })
              }
            }
          ]
        });
      }
      if (callIdx === 4) {
        return jsonResponse({
          tool_calls: [
            {
              id: 'tc-ask',
              function: {
                name: 'ask_user',
                arguments: JSON.stringify({
                  reason: 'Missing applicant details',
                  question: 'Please share Name and Email to fill the form.'
                })
              }
            }
          ]
        });
      }
      // Second user turn resumes with blocked plan state + prior chat history
      return jsonResponse({
        content: 'Resuming step 2 ("Fill fields") with your Name and Email.'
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

    await coordinator.runTask('Fill this application form', {
      id: 7,
      windowId: 1,
      url: 'https://docs.google.com/forms/d/demo/viewform'
    });

    await vi.waitFor(async () => {
      const snap = await coordinator.getUiSnapshot('https://docs.google.com/forms/d/demo/viewform', 7);
      expect(snap.runState.running).toBe(false);
      expect(snap.messages.some((m) => m.role === 'assistant')).toBe(true);
    });

    // Call 4 (right after complete_step) received the crisp conclusion with mid-step scan_page turns rolled back
    const req4Parsed = JSON.parse(requestBodies[3]!) as {
      messages: Array<{ role: string; name?: string; content?: string }>;
    };
    expect(requestBodies[3]).toContain('Form needs Name (#10) and Email (#13).');
    expect(req4Parsed.messages.some((m) => m.role === 'tool' && m.name === 'scan_page')).toBe(
      false
    );

    const midSnap = await coordinator.getUiSnapshot('https://docs.google.com/forms/d/demo/viewform', 7);
    expect(midSnap.planTree[0]?.status).toBe('completed');
    expect(midSnap.planTree[1]?.status).toBe('blocked_on_user');

    // User replies -> second turn automatically receives prior chat + active plan state
    await coordinator.runTask('Use Test User and test@example.com', {
      id: 7,
      windowId: 1,
      url: 'https://docs.google.com/forms/d/demo/viewform'
    });

    await vi.waitFor(async () => {
      const snap = await coordinator.getUiSnapshot('https://docs.google.com/forms/d/demo/viewform', 7);
      expect(snap.runState.running).toBe(false);
      expect(snap.messages.filter((m) => m.role === 'assistant')).toHaveLength(2);
    });

    expect(requestBodies[4]).toContain('[in_progress] Fill fields');
    expect(requestBodies[4]).toContain('Form needs Name (#10) and Email (#13).');
    expect(requestBodies[4]).toContain('Please share Name and Email to fill the form.');
  });

  it('continues running in background when user switches sessions, logs llm api usage, suggests tools, and purges dangling tabs', async () => {
    await saveSettings({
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
      showSteps: true
    });

    mocks.nextCreatedId = 300;
    let resolveStep1Fetch!: (res: Response) => void;
    const step1Deferred = new Promise<Response>((resolve) => {
      resolveStep1Fetch = resolve;
    });

    let callCount = 0;
    globalThis.fetch = vi.fn(async () => {
      callCount += 1;
      if (callCount === 1) {
        return step1Deferred;
      }
      if (callCount === 2) {
        return jsonResponse({
          tool_calls: [
            {
              id: 'tc-suggest',
              function: {
                name: 'suggest_tool',
                arguments: JSON.stringify({
                  name: 'calculator',
                  category: 'math',
                  reason: 'Exact currency summation needed'
                })
              }
            }
          ]
        });
      }
      return jsonResponse({
        content: 'Completed research across tab #300 without closing manually.'
      });
    }) as unknown as typeof fetch;

    const store = new StateGraphStore();
    const sessionStore = new SessionStore();
    const skillStore = new SkillStore();
    const suggestionStore = new ToolSuggestionStore();
    const tabManager = new TabManager(store, sessionStore);
    await tabManager.setTabShared(7, true);
    const coordinator = new AgentCoordinator(
      store,
      tabManager,
      new NvidiaNimClient(),
      sessionStore,
      skillStore,
      suggestionStore
    );

    const session1 = await sessionStore.ensureLoaded();
    const session2 = await sessionStore.createNewSession('Old Inspected Session');
    await sessionStore.switchSession(session1.sessionId);

    // Start task on Session 1
    await coordinator.runTask('Open search tab and summarize', {
      id: 7,
      windowId: 1,
      url: 'https://example.org/home'
    });

    // Switch to Session 2 WHILE Session 1 is awaiting LLM step 1 — must NOT kill Session 1!
    const snapOnSession2 = await coordinator.switchSession(session2.sessionId);
    expect(snapOnSession2.runState.running).toBe(false);
    expect(snapOnSession2.activeSessionId).toBe(session2.sessionId);

    // Let step 1 return open_tab (leaving tab #300 open) and then complete
    resolveStep1Fetch(
      jsonResponse({
        tool_calls: [
          {
            id: 'tc-open-dangling',
            function: {
              name: 'open_tab',
              arguments: JSON.stringify({ query: 'test budget crawl', keepOpen: true })
            }
          }
        ]
      })
    );

    // Wait for background run on Session 1 to finish
    await vi.waitFor(async () => {
      const archive = await sessionStore.exportArchive(session1.sessionId);
      const s1 = archive.sessions[0]!;
      expect(s1.messages.some((m) => m.role === 'assistant')).toBe(true);
    });

    // Session 2 remained completely untouched while Session 1 ran in background
    const s2After = (await sessionStore.exportArchive(session2.sessionId)).sessions[0]!;
    expect(s2After.messages).toHaveLength(0);

    // Session 1 recorded assistant reply, llmApiUsage req/resp word counts, AND purged dangling tab #300
    const s1After = (await sessionStore.exportArchive(session1.sessionId)).sessions[0]!;
    expect(s1After.messages.some((m) => m.role === 'assistant')).toBe(true);
    expect(
      s1After.messages.some(
        (m) => m.role === 'status' && m.text.includes('All agent-opened tabs purged')
      )
    ).toBe(true);
    expect(mocks.tabs.has(300)).toBe(false);
    expect(mocks.tabs.has(7)).toBe(true);

    expect(s1After.llmApiUsage?.length).toBeGreaterThanOrEqual(3);
    expect(s1After.llmApiUsage?.[0]?.['llm api req'].wordCount).toBeGreaterThan(0);
    expect(s1After.llmApiUsage?.[0]?.['llm api resp'].receivedAt).toBeTruthy();

    // Tool suggestion stored cleanly for Options > Capabilities
    const suggestions = await suggestionStore.listSuggestions();
    expect(suggestions.some((s) => s.name === 'calculator')).toBe(true);
  });

  it('keeps tabs open when budget runs out, supports repeating 1.5x budget extension, and purges tabs only when accomplished', async () => {
    await saveSettings({
      provider: 'subq-savant',
      invokeUrl: 'https://api.subq.ai/v1/chat/completions',
      model: 'subq-savant-1.5',
      apiKey: 'subq-test-key',
      maxSteps: 2,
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

    mocks.nextCreatedId = 310;
    let callCount = 0;
    globalThis.fetch = vi.fn(async () => {
      callCount += 1;
      if (callCount === 1) {
        return jsonResponse({
          tool_calls: [
            {
              id: 'tc-form-open',
              function: {
                name: 'open_tab',
                arguments: JSON.stringify({
                  url: 'https://docs.google.com/forms/d/test/edit',
                  keepOpen: true
                })
              }
            }
          ]
        });
      }
      if (callCount === 2) {
        // Step 2 of 2 executes a tool call and exhausts the 2-step budget without final answer
        return jsonResponse({
          tool_calls: [
            {
              id: 'tc-form-scan',
              function: {
                name: 'scan_page',
                arguments: JSON.stringify({ tabId: 310 })
              }
            }
          ]
        });
      }
      // Resumed run (budget 3): finishes cleanly on step 3
      if (callCount === 3) {
        return jsonResponse({
          tool_calls: [
            {
              id: 'tc-form-scroll',
              function: {
                name: 'scroll_page',
                arguments: JSON.stringify({ tabId: 310, direction: 'down' })
              }
            }
          ]
        });
      }
      return jsonResponse({
        content: 'Google Form completed with all requested fields.'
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

    await coordinator.runTask('Create a Google Form', {
      id: 7,
      windowId: 1,
      url: 'https://example.org/docs'
    });

    await vi.waitFor(async () => {
      const snap = await coordinator.getUiSnapshot('https://example.org/docs', 7);
      expect(snap.runState.running).toBe(false);
      expect(snap.messages.some((m) => m.role === 'assistant')).toBe(true);
    });

    // Tab #310 MUST remain open when budget runs out!
    expect(mocks.tabs.has(310)).toBe(true);
    const snapBudget = await coordinator.getUiSnapshot('https://example.org/docs', 7);
    const budgetMsg = snapBudget.messages.find((m) => m.role === 'assistant')!;
    expect(budgetMsg.steps?.length).toBeGreaterThanOrEqual(2);
    expect(budgetMsg.text).toContain('Budget ran out (2/2 steps)');
    expect(budgetMsg.text).not.toContain('Steps taken so far:');
    expect(budgetMsg.text).not.toContain('1. open_tab');
    expect(budgetMsg.text).toContain('#310');
    expect(budgetMsg.tip?.kind).toBe('increase_budget');
    if (budgetMsg.tip?.kind === 'increase_budget') {
      expect(budgetMsg.tip.currentBudget).toBe(2);
      expect(budgetMsg.tip.nextBudget).toBe(3); // ceil(2 * 1.5) = 3
    }

    // User accepts 1.5x budget tip -> task continues with 3 steps and purges tabs ONLY once accomplished
    const resumedSnap = await coordinator.respondToBudgetTip(
      budgetMsg.id,
      3,
      'accept',
      { id: 7, windowId: 1, url: 'https://example.org/docs' }
    );
    expect(resumedSnap.runState.maxSteps).toBe(3);

    await vi.waitFor(async () => {
      const snap = await coordinator.getUiSnapshot('https://example.org/docs', 7);
      expect(snap.runState.running).toBe(false);
      expect(snap.messages.filter((m) => m.role === 'assistant')).toHaveLength(2);
    });

    expect(mocks.tabs.has(310)).toBe(false);
    const finalSnap = await coordinator.getUiSnapshot('https://example.org/docs', 7);
    expect(
      finalSnap.messages.some(
        (m) => m.role === 'status' && m.text.includes('All agent-opened tabs purged')
      )
    ).toBe(true);
  });

  it('never outputs "Completed." or closes agent tabs when model returns empty output or user stops task', async () => {
    await saveSettings({
      provider: 'subq-savant',
      invokeUrl: 'https://api.subq.ai/v1/chat/completions',
      model: 'subq-savant-1.5',
      apiKey: 'subq-test-key',
      maxSteps: 6,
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

    mocks.nextCreatedId = 320;
    let callCount = 0;
    globalThis.fetch = vi.fn(async () => {
      callCount += 1;
      if (callCount === 1) {
        return jsonResponse({
          tool_calls: [
            {
              id: 'tc-open-empty-case',
              function: {
                name: 'open_tab',
                arguments: JSON.stringify({
                  url: 'https://example.org/work',
                  keepOpen: true
                })
              }
            }
          ]
        });
      }
      // Step 2 and Step 3 nudge both yield empty model text & no tool calls
      return jsonResponse({ content: '' });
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

    await coordinator.runTask('Build summary table', {
      id: 7,
      windowId: 1,
      url: 'https://example.org/docs'
    });

    await vi.waitFor(async () => {
      const snap = await coordinator.getUiSnapshot('https://example.org/docs', 7);
      expect(snap.runState.running).toBe(false);
      expect(snap.messages.some((m) => m.role === 'assistant')).toBe(true);
    });

    const snap = await coordinator.getUiSnapshot('https://example.org/docs', 7);
    const assistantMsg = snap.messages.find((m) => m.role === 'assistant')!;
    expect(assistantMsg.text).not.toBe('Completed.');
    expect(assistantMsg.text).toContain('Task incomplete');
    // Incomplete stop must NOT close tab #320
    expect(mocks.tabs.has(320)).toBe(true);

    // Stopping an active task also preserves agent-opened tabs
    await coordinator.stopActiveTask();
    expect(mocks.tabs.has(320)).toBe(true);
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
