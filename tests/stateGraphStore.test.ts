import { beforeEach, describe, expect, it, vi } from 'vitest';

const localMemory = new Map<string, unknown>();
const sessionMemory = new Map<string, unknown>();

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
      },
      session: {
        set: vi.fn(async (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) {
            sessionMemory.set(k, structuredClone(v));
          }
        })
      }
    }
  }
}));

import { StateGraphStore } from '../src/background/graph/stateGraphStore.js';
import type { CompressedDomGraph } from '../src/shared/types.js';

function makeDomGraph(url: string, title: string): CompressedDomGraph {
  return {
    scanId: 'scan-1',
    url,
    canonicalUrl: url.split('#')[0]!,
    title,
    capturedAt: Date.now(),
    viewport: {
      width: 1280,
      height: 800,
      scrollX: 0,
      scrollY: 0,
      scrollWidth: 1280,
      scrollHeight: 2000,
      scrollProgressPct: 0
    },
    stats: {
      totalElementsScanned: 20,
      keptNodes: 5,
      excludedCanvasCount: 0,
      interactiveCount: 2,
      linkCount: 1,
      truncated: false
    },
    nodes: [],
    links: [],
    contentBlocks: []
  };
}

describe('StateGraphStore', () => {
  beforeEach(() => {
    localMemory.clear();
    sessionMemory.clear();
  });

  it('maintains open tabs, attaches compressed DOM subgraphs, and preserves knowledge after managed tab closes', async () => {
    const store = new StateGraphStore();

    await store.syncOpenTabs([
      {
        id: 1,
        windowId: 10,
        active: true,
        url: 'https://acme.dev/blog',
        title: 'Acme Engineering Blog',
        status: 'complete'
      },
      {
        id: 99,
        windowId: 10,
        active: false,
        url: 'https://private.bank.local/account',
        title: 'Private Bank',
        status: 'complete'
      }
    ]);

    // Unshared tabs default to 0 access and are excluded from state graph persistence
    let snap = await store.getGraphSnapshot();
    expect(snap.tabs['1']).toBeUndefined();
    expect(snap.tabs['99']).toBeUndefined();

    // Grant access explicitly to Tab #1 while Tab #99 remains isolated
    await store.setTabShared(1, true);
    await store.syncOpenTabs([
      {
        id: 1,
        windowId: 10,
        active: true,
        url: 'https://acme.dev/blog',
        title: 'Acme Engineering Blog',
        status: 'complete'
      },
      {
        id: 99,
        windowId: 10,
        active: false,
        url: 'https://private.bank.local/account',
        title: 'Private Bank',
        status: 'complete'
      }
    ]);

    await store.setTabDomSubgraph(1, makeDomGraph('https://acme.dev/blog', 'Acme Engineering Blog'));
    await expect(
      store.setTabDomSubgraph(99, makeDomGraph('https://private.bank.local/account', 'Private Bank'))
    ).rejects.toThrow(/not shared/i);

    // Open a managed child tab, scan it, save knowledge, and close it
    await store.upsertTab({
      tabId: 2,
      windowId: 10,
      groupId: 77,
      isManaged: true,
      parentTabId: 1,
      url: 'https://acme.dev/blog/post-1#comments',
      title: 'Post 1',
      status: 'ready'
    });
    await store.addEdge({
      fromTabId: 1,
      fromUrl: 'https://acme.dev/blog',
      toTabId: 2,
      toUrl: 'https://acme.dev/blog/post-1#comments',
      linkText: 'Post 1',
      relation: 'explored_link'
    });

    await store.savePageKnowledge({
      url: 'https://acme.dev/blog/post-1#comments',
      title: 'Post 1: Zero-Copy Storage',
      summary: 'Explains how Acme reduced memory allocations by 40%.',
      keyFacts: ['Reduced allocations by 40%', 'Uses mmap ring buffers'],
      tags: ['eng-blog'],
      sourceTabId: 2,
      parentUrl: 'https://acme.dev/blog'
    });

    // Verify knowledge is attached directly onto the tab node
    snap = await store.getGraphSnapshot();
    expect(snap.tabs['2']?.knowledge?.summary).toContain('40%');

    // Close the managed tab
    await store.removeTab(2);

    snap = await store.getGraphSnapshot();
    expect(snap.tabs['2']).toBeUndefined();
    expect(snap.knowledgeByUrl['https://acme.dev/blog/post-1']?.title).toBe(
      'Post 1: Zero-Copy Storage'
    );

    // Reload from fresh store instance to prove durable persistence
    const reloaded = new StateGraphStore();
    const preview = await reloaded.getKnowledgePreviewForPage('https://acme.dev/blog');
    expect(preview.relatedKnowledge).toHaveLength(1);
    expect(preview.relatedKnowledge[0]?.keyFacts).toContain('Uses mmap ring buffers');

    const hits = await reloaded.queryKnowledge({ query: 'ring buffers' });
    expect(hits).toHaveLength(1);
    expect(hits[0]?.canonicalUrl).toBe('https://acme.dev/blog/post-1');

    // Persist check: heavy domSubgraph is stripped from storage.local to keep RAM/disk lean
    const rawSaved = localMemory.get('webgent_state_graph_v1') as {
      tabs?: Record<string, { domSubgraph: unknown }>;
    };
    expect(rawSaved?.tabs?.['1']?.domSubgraph).toBeNull();
  });
});
