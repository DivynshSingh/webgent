import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const localMemory = new Map<string, unknown>();
  const openTabMap = new Map<
    number,
    { id: number; windowId: number; url: string; title: string; status: string; active: boolean }
  >();
  return {
    localMemory,
    openTabMap,
    nextCreatedTabId: 100,
    mockGroupFn: vi.fn(async (opts: { tabIds: number[]; groupId?: number }) => opts.groupId ?? 555),
    mockGroupUpdateFn: vi.fn(async (groupId: number, props: Record<string, unknown>) => ({
      id: groupId,
      windowId: 1,
      collapsed: false,
      color: 'cyan',
      ...props
    }))
  };
});

vi.mock('webextension-polyfill', () => ({
  default: {
    storage: {
      local: {
        get: vi.fn(async (key: string) => ({ [key]: mocks.localMemory.get(key) })),
        set: vi.fn(async (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) {
            mocks.localMemory.set(k, structuredClone(v));
          }
        })
      }
    },
    tabs: {
      query: vi.fn(async () => Array.from(mocks.openTabMap.values())),
      get: vi.fn(async (tabId: number) => {
        const t = mocks.openTabMap.get(tabId);
        if (!t) throw new Error('Tab missing');
        return t;
      }),
      create: vi.fn(async (props: { url: string; active?: boolean; windowId?: number }) => {
        const id = mocks.nextCreatedTabId++;
        const tab = {
          id,
          windowId: props.windowId ?? 1,
          url: props.url,
          title: `Blog ${id}`,
          status: 'complete',
          active: Boolean(props.active)
        };
        mocks.openTabMap.set(id, tab);
        return tab;
      }),
      remove: vi.fn(async (tabId: number) => {
        mocks.openTabMap.delete(tabId);
      }),
      group: mocks.mockGroupFn,
      sendMessage: vi.fn(async (tabId: number, msg: { type: string }) => {
        const t = mocks.openTabMap.get(tabId);
        if (msg.type === 'PING') return { ok: true };
        if (msg.type === 'SCAN_DOM') {
          return {
            ok: true,
            graph: {
              scanId: `s-${tabId}`,
              url: t?.url ?? '',
              canonicalUrl: t?.url ?? '',
              title: `Engineering Post ${tabId}`,
              capturedAt: Date.now(),
              viewport: {
                width: 1280,
                height: 800,
                scrollX: 0,
                scrollY: 0,
                scrollWidth: 1280,
                scrollHeight: 1600,
                scrollProgressPct: 0
              },
              stats: {
                totalElementsScanned: 30,
                keptNodes: 6,
                excludedCanvasCount: 0,
                interactiveCount: 1,
                linkCount: 0,
                truncated: false
              },
              nodes: [],
              links: [],
              contentBlocks: [
                {
                  nodeId: 1,
                  tag: 'p',
                  section: 'Architecture',
                  text: `Insights from ${t?.url}: reduced tail latency by 35%.`
                }
              ]
            }
          };
        }
        return { ok: true };
      }),
      onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
      onRemoved: { addListener: vi.fn(), removeListener: vi.fn() }
    },
    tabGroups: {
      update: mocks.mockGroupUpdateFn,
      get: vi.fn(async (groupId: number) => ({ id: groupId, windowId: 1, title: 'Webgent' }))
    },
    scripting: {
      executeScript: vi.fn(async () => [])
    }
  }
}));

import { executeAgentTool } from '../src/background/agent/tools.js';
import { StateGraphStore } from '../src/background/graph/stateGraphStore.js';
import { TabManager } from '../src/background/tabs/tabManager.js';

describe('explore_links_in_tab_group', () => {
  beforeEach(() => {
    mocks.localMemory.clear();
    mocks.openTabMap.clear();
    mocks.nextCreatedTabId = 100;
    mocks.mockGroupFn.mockClear();
    mocks.mockGroupUpdateFn.mockClear();
    mocks.openTabMap.set(1, {
      id: 1,
      windowId: 1,
      url: 'https://acme.dev/eng',
      title: 'Acme Eng Blogs',
      status: 'complete',
      active: true
    });
  });

  it('opens linked blog posts in the Webgent tab group, reads them, saves knowledge, and closes managed tabs', async () => {
    const store = new StateGraphStore();
    const tabManager = new TabManager(store);
    await tabManager.setTabShared(1, true);
    await tabManager.syncAllTabs();

    const controller = new AbortController();
    const outcome = await executeAgentTool(
      'explore_links_in_tab_group',
      {
        urls: [
          'https://acme.dev/eng/post-a',
          'https://acme.dev/eng/post-b',
          'https://acme.dev/eng/post-a' // duplicate should be deduplicated
        ],
        reason: 'Reading Acme engineering blogs'
      },
      {
        activeTabId: 1,
        activeWindowId: 1,
        activeUrl: 'https://acme.dev/eng',
        settings: {
          provider: 'nvidia-nim',
          invokeUrl: 'https://integrate.api.nvidia.com/v1/chat/completions',
          model: 'thinkingmachines/inkling-2-mini',
          apiKey: 'nvapi-k',
          maxSteps: 10,
          maxCrawlPages: 10,
          temperature: 1,
          topP: 1,
          maxTokens: 2048,
          stream: false,
          reasoningEffort: 'high',
          hoverExpand: false,
          crtSize: 72,
          showSteps: true
        },
        store,
        tabManager,
        signal: controller.signal,
        onProgress: vi.fn(async () => undefined),
        registerManagedTab: vi.fn(),
        unregisterManagedTab: vi.fn()
      }
    );

    const parsed = JSON.parse(outcome.content) as {
      exploredCount: number;
      keptOpen: boolean;
      pages: Array<{ url: string; status: string }>;
    };

    expect(parsed.exploredCount).toBe(2);
    expect(parsed.keptOpen).toBe(false);
    expect(mocks.mockGroupFn).toHaveBeenCalledTimes(2);
    expect(mocks.mockGroupUpdateFn).toHaveBeenCalledWith(555, {
      title: 'Webgent',
      color: 'grey',
      collapsed: false
    });

    // Managed tabs were auto-closed after reading, leaving only the original tab open
    expect(mocks.openTabMap.size).toBe(1);
    expect(mocks.openTabMap.has(1)).toBe(true);

    // Knowledge from both closed managed tabs remains securely stored in StateGraphStore
    const preview = await store.getKnowledgePreviewForPage('https://acme.dev/eng');
    expect(preview.relatedKnowledge).toHaveLength(2);
    expect(preview.relatedKnowledge.map((k) => k.summary).join(' ')).toContain(
      'reduced tail latency by 35%'
    );
  });
});
