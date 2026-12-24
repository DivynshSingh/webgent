import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const localMemory = new Map<string, unknown>();
  const tabs = new Map<
    number,
    {
      id: number;
      windowId: number;
      url: string;
      title: string;
      status: string;
      active: boolean;
      discarded?: boolean;
    }
  >();
  return {
    localMemory,
    tabs,
    reloadMock: vi.fn(async (tabId: number) => {
      const t = tabs.get(tabId);
      if (t) {
        t.discarded = false;
        t.status = 'complete';
      }
    }),
    executeScriptMock: vi.fn(async () => [])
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
      query: vi.fn(async () => Array.from(mocks.tabs.values())),
      get: vi.fn(async (id: number) => mocks.tabs.get(id)),
      reload: mocks.reloadMock,
      onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
      onRemoved: { addListener: vi.fn(), removeListener: vi.fn() },
      sendMessage: vi.fn(async (tabId: number, msg: { type: string }) => {
        const t = mocks.tabs.get(tabId);
        if (msg.type === 'PING') return { ok: true };
        if (msg.type === 'SCAN_DOM') {
          return {
            ok: true,
            graph: {
              scanId: `s-${tabId}`,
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
                scrollHeight: 800,
                scrollProgressPct: 100
              },
              stats: {
                totalElementsScanned: 5,
                keptNodes: 2,
                excludedCanvasCount: 0,
                interactiveCount: 0,
                linkCount: 0,
                truncated: false
              },
              nodes: [],
              links: [],
              contentBlocks: []
            }
          };
        }
        return { ok: true, message: 'OK' };
      })
    },
    scripting: { executeScript: mocks.executeScriptMock }
  }
}));

import { browserTabGroups } from '../src/shared/browser.js';
import { StateGraphStore } from '../src/background/graph/stateGraphStore.js';
import {
  BraveChromiumTabGroupAdapter,
  NoopTabGroupAdapter,
  type ITabGroupAdapter
} from '../src/background/tabs/tabGroupAdapter.js';
import { TabManager } from '../src/background/tabs/tabManager.js';

describe('Tab sharing privacy controls', () => {
  beforeEach(() => {
    mocks.localMemory.clear();
    mocks.tabs.clear();
    mocks.tabs.set(1, {
      id: 1,
      windowId: 1,
      url: 'https://public.dev/docs',
      title: 'Public Docs',
      status: 'complete',
      active: true
    });
    mocks.tabs.set(2, {
      id: 2,
      windowId: 1,
      url: 'https://mail.private.internal/inbox',
      title: 'Private Inbox',
      status: 'complete',
      active: false
    });
  });

  it('defaults to 0 shared tabs, blocks unshared access/metadata storage, and enables explicit opt-in per tab', async () => {
    const store = new StateGraphStore();
    const tabManager = new TabManager(store);

    await tabManager.syncAllTabs();

    // Default 0 access: neither open tab is shared automatically
    const { tabs: initialList } = await tabManager.getTabSharingList();
    expect(initialList.map((t) => t.shared)).toEqual([false, false]);

    const initialSummary = await store.getCompactGraphSummary();
    expect(initialSummary.tabs).toEqual([]);
    expect(initialSummary.activeTabId).toBeNull();
    expect(initialSummary.sharedTabCount).toBe(0);
    expect(initialSummary.excludedTabCount).toBe(2);

    // Unshared private URLs/titles must not be persisted into graph.tabs
    const rawGraph = await store.getGraphSnapshot();
    expect(Object.keys(rawGraph.tabs)).toHaveLength(0);

    // Both scanning, READ_TEXT_CHUNK via sendToTab, and actions are blocked on unshared tabs
    await expect(tabManager.scanTabDomWithArtifacts(1)).rejects.toThrow(/not shared/i);
    await expect(tabManager.scanTabDomWithArtifacts(2)).rejects.toThrow(/not shared/i);
    await expect(
      tabManager.sendToTab(2, { type: 'READ_TEXT_CHUNK', offset: 0, limit: 10 })
    ).rejects.toThrow(/not shared/i);
    const blockedAction = await tabManager.runTabAction(2, {
      type: 'SCROLL_PAGE',
      direction: 'down'
    });
    expect(blockedAction.ok).toBe(false);
    expect(blockedAction.message).toMatch(/not shared/i);

    // Explicit opt-in sharing for Tab #1 exposes ONLY Tab #1 while keeping Tab #2 blocked
    await tabManager.setTabShared(1, true);
    const { tabs: afterOptInList } = await tabManager.getTabSharingList({ skipSync: true });
    expect(afterOptInList.find((t) => t.tabId === 1)?.shared).toBe(true);
    expect(afterOptInList.find((t) => t.tabId === 2)?.shared).toBe(false);

    const summaryAfter = await store.getCompactGraphSummary();
    expect(summaryAfter.tabs.map((t) => t.tabId)).toEqual([1]);
    expect(summaryAfter.sharedTabCount).toBe(1);
    expect(summaryAfter.excludedTabCount).toBe(1);
    await expect(tabManager.scanTabDomWithArtifacts(1)).resolves.toBeDefined();
    await expect(tabManager.scanTabDomWithArtifacts(2)).rejects.toThrow(/not shared/i);

    // Revoking Tab #1 removes its node from context graph and re-blocks access
    await tabManager.setTabShared(1, false);
    const revokedGraph = await store.getGraphSnapshot();
    expect(revokedGraph.tabs['1']).toBeUndefined();
    await expect(tabManager.scanTabDomWithArtifacts(1)).rejects.toThrow(/not shared/i);
  });

  it('wakes discarded/sleeping background tabs via reload and surfaces real scripting errors', async () => {
    mocks.reloadMock.mockClear();
    mocks.executeScriptMock.mockClear();
    mocks.tabs.set(3, {
      id: 3,
      windowId: 1,
      url: 'https://www.kaggle.com/competitions',
      title: 'Kaggle',
      status: 'unloaded',
      active: false,
      discarded: true
    });

    const store = new StateGraphStore();
    const tabManager = new TabManager(store);
    await store.setTabShared(3, true);
    await expect(tabManager.scanTabDomWithArtifacts(3)).resolves.toBeDefined();
    expect(mocks.reloadMock).toHaveBeenCalledWith(3);

    // If scripting is blocked by extension permissions, surface exact reason instead of generic URL error
    mocks.tabs.set(4, {
      id: 4,
      windowId: 1,
      url: 'https://www.kaggle.com/account',
      title: 'Kaggle Account',
      status: 'complete',
      active: false
    });
    await store.setTabShared(4, true);
    const { browser } = await import('../src/shared/browser.js');
    vi.mocked(browser.tabs.sendMessage).mockRejectedValueOnce(
      new Error('Could not establish connection. Receiving end does not exist.')
    );
    mocks.executeScriptMock.mockRejectedValueOnce(
      new Error('Cannot access contents of url "https://www.kaggle.com/account".')
    );

    await expect(tabManager.scanTabDomWithArtifacts(4)).rejects.toThrow(
      /Site Access.*chrome:\/\/extensions/i
    );
  });

  it('attaches tab group metadata via ITabGroupAdapter when supported and falls back cleanly on NoopTabGroupAdapter', async () => {
    const store = new StateGraphStore();

    mocks.tabs.set(101, {
      id: 101,
      windowId: 1,
      url: 'https://brave.com/docs',
      title: 'Brave Docs',
      status: 'complete',
      active: true,
      groupId: 9
    } as typeof mocks.tabs extends Map<number, infer V> ? V : never);
    mocks.tabs.set(102, {
      id: 102,
      windowId: 1,
      url: 'https://example.com',
      title: 'Standalone',
      status: 'complete',
      active: false,
      groupId: -1
    } as typeof mocks.tabs extends Map<number, infer V> ? V : never);

    const mockAdapter: ITabGroupAdapter = {
      isSupported: () => true,
      listGroups: async () => [
        {
          groupId: 9,
          windowId: 1,
          title: 'Work Docs',
          color: 'cyan',
          collapsed: false
        }
      ],
      getGroup: async () => null,
      groupTabs: async () => 9,
      updateGroup: async () => null
    };

    const groupedManager = new TabManager(store, undefined, mockAdapter);
    const groupedRes = await groupedManager.getTabSharingList({ skipSync: true });
    expect(groupedRes.supportsTabGroups).toBe(true);
    expect(groupedRes.tabs.find((t) => t.tabId === 101)).toMatchObject({
      groupId: 9,
      groupTitle: 'Work Docs',
      groupColor: 'cyan'
    });
    expect(groupedRes.tabs.find((t) => t.tabId === 102)?.groupId).toBeUndefined();

    // Verify BraveChromiumTabGroupAdapter translates TabGroupInfo accurately
    const isSupportedSpy = vi.spyOn(browserTabGroups, 'isSupported').mockReturnValue(true);
    const queryGroupsSpy = vi
      .spyOn(browserTabGroups, 'queryGroups')
      .mockResolvedValue([{ id: 9, windowId: 1, title: '', color: 'blue', collapsed: true }]);
    try {
      const braveAdapter = new BraveChromiumTabGroupAdapter();
      expect(braveAdapter.isSupported()).toBe(true);
      await expect(braveAdapter.listGroups()).resolves.toEqual([
        {
          groupId: 9,
          windowId: 1,
          title: 'Group #9',
          color: 'blue',
          collapsed: true
        }
      ]);
    } finally {
      isSupportedSpy.mockRestore();
      queryGroupsSpy.mockRestore();
    }

    // Verify NoopTabGroupAdapter disables grouping cleanly on browsers without tabGroups API
    const noopManager = new TabManager(store, undefined, new NoopTabGroupAdapter());
    const noopRes = await noopManager.getTabSharingList({ skipSync: true });
    expect(noopRes.supportsTabGroups).toBe(false);
    expect(noopRes.tabs.find((t) => t.tabId === 101)?.groupId).toBeUndefined();
    expect(noopRes.tabs.find((t) => t.tabId === 101)?.groupTitle).toBeUndefined();
  });
});
