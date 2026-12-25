import { browser, canonicalizeUrl } from '../../shared/browser.js';
import type {
  BrowserStateGraph,
  CompressedDomGraph,
  ContextGraphChange,
  GraphEdge,
  KnowledgeSection,
  PageKnowledge,
  TabNodeStatus,
  TabStateNode
} from '../../shared/types.js';

export type GraphChangedEvent = {
  trigger: string;
  changedTabIds: number[];
  changes: ContextGraphChange[];
  artifactIds?: string[];
  graph: BrowserStateGraph;
};

export type GraphChangedListener = (event: GraphChangedEvent) => Promise<void> | void;

const GRAPH_STORAGE_KEY = 'webgent_state_graph_v1';
const SESSION_CACHE_KEY = 'webgent_session_graph_cache_v1';
const MAX_EDGES = 100;
const MAX_KNOWLEDGE_ENTRIES = 60;
const MAX_RUNTIME_DOM_SUBGRAPHS = 6;

export interface BrowserTabLike {
  id?: number | undefined;
  windowId?: number | undefined;
  groupId?: number | undefined;
  active?: boolean | undefined;
  url?: string | undefined;
  title?: string | undefined;
  status?: string | undefined;
}

function createEmptyGraph(): BrowserStateGraph {
  return {
    version: 1,
    activeTabId: null,
    tabs: {},
    knowledgeByUrl: {},
    edges: [],
    agentTabGroup: {
      groupId: null,
      windowId: null,
      managedTabIds: []
    },
    sharedTabIds: [],
    openTabCount: 0,
    updatedAt: Date.now()
  };
}

export class StateGraphStore {
  private graph: BrowserStateGraph | null = null;
  private initPromise: Promise<BrowserStateGraph> | null = null;
  private persistChain: Promise<void> = Promise.resolve();
  private changeListeners = new Set<GraphChangedListener>();

  onGraphChanged(listener: GraphChangedListener): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  private async emitChange(
    trigger: string,
    changedTabIds: number[],
    changes: ContextGraphChange[],
    artifactIds?: string[]
  ): Promise<void> {
    if (!this.graph || changes.length === 0) return;
    const evt: GraphChangedEvent = {
      trigger,
      changedTabIds,
      changes,
      graph: structuredClone(this.graph)
    };
    if (artifactIds && artifactIds.length > 0) {
      evt.artifactIds = artifactIds;
    }
    for (const listener of this.changeListeners) {
      await listener(evt);
    }
  }

  async ensureLoaded(): Promise<BrowserStateGraph> {
    if (this.graph) return this.graph;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      let loaded: BrowserStateGraph | null = null;

      // Prefer local extension storage (isolated from webpages & durable across SW restarts)
      try {
        const res = await browser.storage.local.get(GRAPH_STORAGE_KEY);
        const candidate = res[GRAPH_STORAGE_KEY] as Partial<BrowserStateGraph> | undefined;
        if (candidate && typeof candidate === 'object' && candidate.tabs && candidate.knowledgeByUrl) {
          const sharedIds = Array.isArray(candidate.sharedTabIds)
            ? candidate.sharedTabIds.filter((id): id is number => typeof id === 'number')
            : [];
          const managedIds = Array.isArray(candidate.agentTabGroup?.managedTabIds)
            ? candidate.agentTabGroup.managedTabIds.filter(
                (id): id is number => typeof id === 'number'
              )
            : [];
          const allowedSet = new Set<number>([...sharedIds, ...managedIds]);
          const sanitizedTabs: Record<string, TabStateNode> = {};
          for (const [k, node] of Object.entries(candidate.tabs)) {
            if (node && typeof node.tabId === 'number' && allowedSet.has(node.tabId)) {
              sanitizedTabs[k] = node;
            }
          }

          loaded = {
            version: 1,
            activeTabId:
              typeof candidate.activeTabId === 'number' && allowedSet.has(candidate.activeTabId)
                ? candidate.activeTabId
                : null,
            tabs: sanitizedTabs,
            knowledgeByUrl: candidate.knowledgeByUrl,
            edges: Array.isArray(candidate.edges) ? candidate.edges : [],
            agentTabGroup: {
              groupId: candidate.agentTabGroup?.groupId ?? null,
              windowId: candidate.agentTabGroup?.windowId ?? null,
              managedTabIds: managedIds
            },
            sharedTabIds: Array.from(new Set(sharedIds)),
            openTabCount:
              typeof candidate.openTabCount === 'number'
                ? candidate.openTabCount
                : Object.keys(sanitizedTabs).length,
            updatedAt: candidate.updatedAt ?? Date.now()
          };
        }
      } catch {
        // Ignore storage read issues and fall back to fresh graph
      }

      this.graph = loaded ?? createEmptyGraph();
      this.initPromise = null;
      return this.graph;
    })();

    return this.initPromise;
  }

  private async persist(): Promise<void> {
    const current = this.graph;
    if (!current) return;
    current.updatedAt = Date.now();

    // Evict older cached DOM subgraphs from inactive tabs in runtime memory
    const cachedTabs = Object.values(current.tabs).filter(
      (t) => t.domSubgraph !== null && t.tabId !== current.activeTabId
    );
    if (cachedTabs.length > MAX_RUNTIME_DOM_SUBGRAPHS) {
      cachedTabs.sort((a, b) => (a.lastScannedAt ?? 0) - (b.lastScannedAt ?? 0));
      const excess = cachedTabs.length - MAX_RUNTIME_DOM_SUBGRAPHS;
      for (let i = 0; i < excess; i += 1) {
        cachedTabs[i]!.domSubgraph = null;
      }
    }

    // Strip heavy domSubgraph payloads before writing graph metadata to local storage
    const lightweightTabs: Record<string, TabStateNode> = {};
    for (const [k, node] of Object.entries(current.tabs)) {
      lightweightTabs[k] = {
        ...node,
        domSubgraph: null
      };
    }

    const snapshot: BrowserStateGraph = {
      ...current,
      tabs: lightweightTabs,
      knowledgeByUrl: structuredClone(current.knowledgeByUrl),
      edges: structuredClone(current.edges),
      agentTabGroup: {
        ...current.agentTabGroup,
        managedTabIds: [...current.agentTabGroup.managedTabIds]
      },
      sharedTabIds: [...(current.sharedTabIds ?? [])]
    };
    this.persistChain = this.persistChain
      .then(async () => {
        await browser.storage.local.set({ [GRAPH_STORAGE_KEY]: snapshot });
        const sessionArea = (
          browser.storage as unknown as {
            session?: { set: (items: Record<string, unknown>) => Promise<void> };
          }
        ).session;
        if (sessionArea && typeof sessionArea.set === 'function') {
          await sessionArea.set({
            [SESSION_CACHE_KEY]: {
              activeTabId: snapshot.activeTabId,
              agentTabGroup: snapshot.agentTabGroup,
              tabCount: Object.keys(snapshot.tabs).length,
              knowledgeCount: Object.keys(snapshot.knowledgeByUrl).length,
              updatedAt: snapshot.updatedAt
            }
          });
        }
      })
      .catch(() => {
        // Prevent a single storage error from breaking subsequent serialized writes
      });

    return this.persistChain;
  }

  private isAccessibleInGraph(graph: BrowserStateGraph, tabId: number): boolean {
    return (
      (graph.sharedTabIds ?? []).includes(tabId) ||
      graph.agentTabGroup.managedTabIds.includes(tabId)
    );
  }

  private buildTabNodeFromMeta(
    tabId: number,
    meta: BrowserTabLike,
    graph: BrowserStateGraph
  ): TabStateNode {
    const url = meta.url ?? '';
    const canonical = url ? canonicalizeUrl(url) : '';
    const existing = graph.tabs[String(tabId)];
    return {
      tabId,
      windowId: meta.windowId ?? existing?.windowId ?? -1,
      groupId:
        typeof meta.groupId === 'number' && meta.groupId >= 0
          ? meta.groupId
          : existing?.groupId ?? null,
      isManaged: existing?.isManaged ?? graph.agentTabGroup.managedTabIds.includes(tabId),
      parentTabId: existing?.parentTabId ?? null,
      url,
      canonicalUrl: canonical,
      title: meta.title ?? existing?.title ?? '',
      status: meta.status === 'loading' ? 'loading' : 'ready',
      lastScannedAt: existing?.lastScannedAt ?? null,
      domSubgraph: existing?.domSubgraph ?? null,
      knowledge: canonical ? graph.knowledgeByUrl[canonical] ?? null : null
    };
  }

  async syncOpenTabs(openTabs: BrowserTabLike[]): Promise<BrowserStateGraph> {
    const graph = await this.ensureLoaded();
    const prevOpenCount = graph.openTabCount;
    const prevSharedCount = (graph.sharedTabIds ?? []).length;
    const prevManagedCount = graph.agentTabGroup.managedTabIds.length;
    const numericOpenTabs = openTabs.filter(
      (t): t is BrowserTabLike & { id: number } => typeof t.id === 'number'
    );
    const liveIds = new Set<string>(numericOpenTabs.map((t) => String(t.id)));
    graph.openTabCount = numericOpenTabs.length;

    graph.agentTabGroup.managedTabIds = graph.agentTabGroup.managedTabIds.filter((id) =>
      liveIds.has(String(id))
    );
    graph.sharedTabIds = (graph.sharedTabIds ?? []).filter((id) =>
      liveIds.has(String(id))
    );

    const changes: ContextGraphChange[] = [];
    const changedTabIds: number[] = [];

    for (const t of numericOpenTabs) {
      const key = String(t.id);
      if (!this.isAccessibleInGraph(graph, t.id)) {
        if (graph.tabs[key]) {
          delete graph.tabs[key];
          changedTabIds.push(t.id);
          changes.push({
            tabId: t.id,
            changeType: 'tab_removed',
            detail: `Removed unshared tab #${t.id} from context graph`
          });
        }
        if (graph.activeTabId === t.id) {
          graph.activeTabId = null;
        }
        continue;
      }

      const url = t.url ?? '';
      const canonical = url ? canonicalizeUrl(url) : '';
      const existing = graph.tabs[key];
      const knownKnowledge = canonical ? graph.knowledgeByUrl[canonical] ?? null : null;

      const status: TabNodeStatus =
        t.status === 'loading' ? 'loading' : existing?.status === 'error' ? 'error' : 'ready';

      const urlChanged = Boolean(
        existing && existing.canonicalUrl && existing.canonicalUrl !== canonical
      );
      const nextGroupId = typeof t.groupId === 'number' && t.groupId >= 0 ? t.groupId : null;
      const nextTitle = t.title ?? existing?.title ?? '';

      if (!existing) {
        changes.push({
          tabId: t.id,
          changeType: 'tab_added',
          url,
          detail: `Synced shared tab #${t.id} (${url || 'blank'})`
        });
        changedTabIds.push(t.id);
      } else if (
        existing.url !== url ||
        existing.title !== nextTitle ||
        existing.status !== status ||
        existing.groupId !== nextGroupId
      ) {
        changes.push({
          tabId: t.id,
          changeType: 'tab_updated',
          url,
          detail: `Updated shared tab #${t.id} (${status})`
        });
        changedTabIds.push(t.id);
      }

      graph.tabs[key] = {
        tabId: t.id,
        windowId: t.windowId ?? existing?.windowId ?? -1,
        groupId: nextGroupId,
        isManaged: existing?.isManaged ?? graph.agentTabGroup.managedTabIds.includes(t.id),
        parentTabId: existing?.parentTabId ?? null,
        url,
        canonicalUrl: canonical,
        title: nextTitle,
        status,
        lastScannedAt: urlChanged ? null : existing?.lastScannedAt ?? null,
        domSubgraph: urlChanged ? null : existing?.domSubgraph ?? null,
        knowledge: knownKnowledge ?? (urlChanged ? null : existing?.knowledge ?? null)
      };

      if (t.active && graph.activeTabId !== t.id) {
        graph.activeTabId = t.id;
        changes.push({
          tabId: t.id,
          changeType: 'tab_activated',
          url,
          detail: `Active shared tab #${t.id}`
        });
        changedTabIds.push(t.id);
      }
    }

    // Remove closed or non-accessible tabs from active tab map while preserving explicit knowledgeByUrl
    for (const key of Object.keys(graph.tabs)) {
      const node = graph.tabs[key]!;
      if (!liveIds.has(key) || !this.isAccessibleInGraph(graph, node.tabId)) {
        changes.push({
          tabId: node.tabId,
          changeType: 'tab_removed',
          url: node.url,
          detail: `Removed closed tab #${node.tabId}`
        });
        changedTabIds.push(node.tabId);
        delete graph.tabs[key];
      }
    }

    if (graph.activeTabId !== null && !this.isAccessibleInGraph(graph, graph.activeTabId)) {
      graph.activeTabId = null;
    }

    if (
      changes.length === 0 &&
      prevOpenCount === graph.openTabCount &&
      prevSharedCount === (graph.sharedTabIds ?? []).length &&
      prevManagedCount === graph.agentTabGroup.managedTabIds.length
    ) {
      return graph;
    }

    await this.persist();
    await this.emitChange('sync_tabs', changedTabIds, changes);
    return graph;
  }

  async upsertTab(params: {
    tabId: number;
    windowId?: number;
    groupId?: number | null;
    isManaged?: boolean;
    parentTabId?: number | null;
    url?: string;
    title?: string;
    status?: TabNodeStatus;
  }): Promise<TabStateNode | null> {
    const graph = await this.ensureLoaded();
    const key = String(params.tabId);

    if (params.isManaged === true && !graph.agentTabGroup.managedTabIds.includes(params.tabId)) {
      graph.agentTabGroup.managedTabIds.push(params.tabId);
    }

    // Privacy gate: do not persist unshared tabs into context graph or session history revisions
    if (!this.isAccessibleInGraph(graph, params.tabId)) {
      const prevUnshared = graph.tabs[key];
      if (prevUnshared) {
        delete graph.tabs[key];
        await this.persist();
      }
      return null;
    }

    const prev = graph.tabs[key];
    const url = params.url ?? prev?.url ?? '';
    const canonical = url ? canonicalizeUrl(url) : prev?.canonicalUrl ?? '';
    const urlChanged = Boolean(
      prev && canonical && prev.canonicalUrl && prev.canonicalUrl !== canonical
    );
    const linkedKnowledge = canonical ? graph.knowledgeByUrl[canonical] ?? null : null;

    const node: TabStateNode = {
      tabId: params.tabId,
      windowId: params.windowId ?? prev?.windowId ?? -1,
      groupId: params.groupId !== undefined ? params.groupId : prev?.groupId ?? null,
      isManaged:
        params.isManaged !== undefined
          ? params.isManaged
          : prev?.isManaged ?? graph.agentTabGroup.managedTabIds.includes(params.tabId),
      parentTabId:
        params.parentTabId !== undefined ? params.parentTabId : prev?.parentTabId ?? null,
      url,
      canonicalUrl: canonical,
      title: params.title ?? prev?.title ?? '',
      status: params.status ?? prev?.status ?? 'ready',
      lastScannedAt: urlChanged ? null : prev?.lastScannedAt ?? null,
      domSubgraph: urlChanged ? null : prev?.domSubgraph ?? null,
      knowledge: linkedKnowledge ?? (urlChanged ? null : prev?.knowledge ?? null)
    };

    const meaningfulDiff =
      !prev ||
      prev.url !== node.url ||
      prev.title !== node.title ||
      prev.status !== node.status ||
      prev.groupId !== node.groupId ||
      prev.isManaged !== node.isManaged;

    graph.tabs[key] = node;
    await this.persist();
    if (meaningfulDiff) {
      await this.emitChange(
        prev ? 'tab_updated' : 'tab_created',
        [params.tabId],
        [
          {
            tabId: params.tabId,
            changeType: prev ? 'tab_updated' : 'tab_added',
            url: node.url,
            detail: prev
              ? `Tab #${params.tabId} updated (${node.status}): ${node.url || node.title}`
              : `Tab #${params.tabId} created: ${node.url || node.title}`
          }
        ]
      );
    }
    return node;
  }

  async removeTab(tabId: number): Promise<void> {
    const graph = await this.ensureLoaded();
    const prev = graph.tabs[String(tabId)];
    delete graph.tabs[String(tabId)];
    graph.agentTabGroup.managedTabIds = graph.agentTabGroup.managedTabIds.filter(
      (id) => id !== tabId
    );
    graph.sharedTabIds = (graph.sharedTabIds ?? []).filter((id) => id !== tabId);
    if (typeof graph.openTabCount === 'number' && graph.openTabCount > 0) {
      graph.openTabCount = Math.max(Object.keys(graph.tabs).length, graph.openTabCount - 1);
    }
    if (graph.activeTabId === tabId) {
      graph.activeTabId = null;
    }
    await this.persist();
    if (prev) {
      await this.emitChange(
        'tab_removed',
        [tabId],
        [
          {
            tabId,
            changeType: 'tab_removed',
            url: prev.url,
            detail: `Tab #${tabId} closed (${prev.url})`
          }
        ]
      );
    }
  }

  async setActiveTab(tabId: number): Promise<void> {
    const graph = await this.ensureLoaded();
    if (!this.isAccessibleInGraph(graph, tabId)) {
      if (graph.activeTabId !== null) {
        graph.activeTabId = null;
        await this.persist();
      }
      return;
    }
    if (graph.activeTabId === tabId) return;
    graph.activeTabId = tabId;
    await this.persist();
    await this.emitChange(
      'tab_activated',
      [tabId],
      [
        {
          tabId,
          changeType: 'tab_activated',
          url: graph.tabs[String(tabId)]?.url ?? '',
          detail: `Switched active tab to #${tabId}`
        }
      ]
    );
  }

  async setAgentTabGroup(groupId: number | null, windowId: number | null, addTabIds: number[] = []): Promise<void> {
    const graph = await this.ensureLoaded();
    graph.agentTabGroup.groupId = groupId;
    graph.agentTabGroup.windowId = windowId;
    const set = new Set(graph.agentTabGroup.managedTabIds);
    for (const id of addTabIds) {
      set.add(id);
      const tab = graph.tabs[String(id)];
      if (tab) {
        tab.isManaged = true;
        tab.groupId = groupId;
      }
    }
    graph.agentTabGroup.managedTabIds = Array.from(set);
    await this.persist();
    await this.emitChange('agent_tab_group_updated', addTabIds, [
      {
        tabId: addTabIds[0] ?? -1,
        changeType: 'group_updated',
        detail: `Grouped ${addTabIds.length} tab(s) into Webgent tab group #${groupId}`
      }
    ]);
  }

  async getAgentTabGroup(): Promise<{
    groupId: number | null;
    windowId: number | null;
    managedTabIds: number[];
  }> {
    const graph = await this.ensureLoaded();
    return { ...graph.agentTabGroup, managedTabIds: [...graph.agentTabGroup.managedTabIds] };
  }

  async setTabDomSubgraph(
    tabId: number,
    domGraph: CompressedDomGraph,
    artifactIds?: string[]
  ): Promise<TabStateNode> {
    const graph = await this.ensureLoaded();
    if (!this.isAccessibleInGraph(graph, tabId)) {
      throw new Error(`Tab #${tabId} is not shared with the agent.`);
    }
    const key = String(tabId);
    const existing = graph.tabs[key];
    const canonical = domGraph.canonicalUrl || canonicalizeUrl(domGraph.url);
    const storedKnowledge = graph.knowledgeByUrl[canonical] ?? existing?.knowledge ?? null;

    // Strip rawHtml before storing on TabStateNode so raw HTML lives once in RawArtifactRecord
    const { rawHtml: _ignoredHtml, ...compactSubgraph } = domGraph;

    const node: TabStateNode = {
      tabId,
      windowId: existing?.windowId ?? -1,
      groupId: existing?.groupId ?? null,
      isManaged: existing?.isManaged ?? false,
      parentTabId: existing?.parentTabId ?? null,
      url: domGraph.url,
      canonicalUrl: canonical,
      title: domGraph.title || existing?.title || '',
      status: 'ready',
      lastScannedAt: domGraph.capturedAt,
      domSubgraph: compactSubgraph,
      knowledge: storedKnowledge
    };

    graph.tabs[key] = node;
    await this.persist();
    await this.emitChange(
      'dom_scanned',
      [tabId],
      [
        {
          tabId,
          changeType: 'dom_scanned',
          url: domGraph.url,
          detail: `Scanned DOM of tab #${tabId} (${domGraph.stats.keptNodes} nodes, ${domGraph.stats.linkCount} links)`
        }
      ],
      artifactIds
    );
    return node;
  }

  async savePageKnowledge(input: {
    url: string;
    title: string;
    summary: string;
    keyFacts: string[];
    sections?: KnowledgeSection[];
    tags?: string[];
    rawExcerpt?: string;
    sourceTabId?: number | null;
    parentUrl?: string | null;
  }): Promise<PageKnowledge> {
    const graph = await this.ensureLoaded();
    if (typeof input.sourceTabId === 'number' && !this.isAccessibleInGraph(graph, input.sourceTabId)) {
      throw new Error(`Tab #${input.sourceTabId} is not shared with the agent.`);
    }
    const canonical = canonicalizeUrl(input.url);
    const existing = graph.knowledgeByUrl[canonical];
    const now = Date.now();

    const knowledge: PageKnowledge = {
      url: input.url,
      canonicalUrl: canonical,
      title: input.title || existing?.title || canonical,
      summary: input.summary,
      keyFacts: input.keyFacts.length > 0 ? input.keyFacts : existing?.keyFacts ?? [],
      sections: input.sections ?? existing?.sections ?? [],
      tags: input.tags ?? existing?.tags ?? [],
      rawExcerpt: input.rawExcerpt ?? existing?.rawExcerpt ?? '',
      sourceTabId: input.sourceTabId !== undefined ? input.sourceTabId : existing?.sourceTabId ?? null,
      parentUrl: input.parentUrl !== undefined ? input.parentUrl : existing?.parentUrl ?? null,
      capturedAt: existing?.capturedAt ?? now,
      updatedAt: now
    };

    graph.knowledgeByUrl[canonical] = knowledge;

    // Evict oldest knowledge entries only if exceeding generous cap
    const keys = Object.keys(graph.knowledgeByUrl);
    if (keys.length > MAX_KNOWLEDGE_ENTRIES) {
      const sorted = keys
        .map((k) => graph.knowledgeByUrl[k]!)
        .sort((a, b) => a.updatedAt - b.updatedAt);
      const excess = sorted.length - MAX_KNOWLEDGE_ENTRIES;
      for (let i = 0; i < excess; i += 1) {
        delete graph.knowledgeByUrl[sorted[i]!.canonicalUrl];
      }
    }

    // Attach knowledge directly onto any matching TabStateNode
    for (const tabNode of Object.values(graph.tabs)) {
      if (tabNode.canonicalUrl === canonical || tabNode.tabId === input.sourceTabId) {
        tabNode.knowledge = knowledge;
      }
    }

    await this.persist();
    await this.emitChange(
      'knowledge_saved',
      typeof input.sourceTabId === 'number' ? [input.sourceTabId] : [],
      [
        {
          tabId: input.sourceTabId ?? -1,
          changeType: 'knowledge_saved',
          url: canonical,
          detail: `Saved knowledge for ${canonical}`
        }
      ]
    );
    return knowledge;
  }

  async addEdge(edge: Omit<GraphEdge, 'id' | 'createdAt'>): Promise<GraphEdge> {
    const graph = await this.ensureLoaded();
    const created: GraphEdge = {
      ...edge,
      fromUrl: canonicalizeUrl(edge.fromUrl),
      toUrl: canonicalizeUrl(edge.toUrl),
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      createdAt: Date.now()
    };
    graph.edges.push(created);
    if (graph.edges.length > MAX_EDGES) {
      graph.edges = graph.edges.slice(graph.edges.length - MAX_EDGES);
    }
    await this.persist();
    return created;
  }

  async queryKnowledge(params: {
    query?: string;
    url?: string;
    limit?: number;
  }): Promise<PageKnowledge[]> {
    const graph = await this.ensureLoaded();
    const all = Object.values(graph.knowledgeByUrl);
    const limit = Math.max(1, Math.min(30, params.limit ?? 10));

    if (params.url) {
      const target = canonicalizeUrl(params.url);
      const exact = graph.knowledgeByUrl[target];
      if (exact && !params.query) return [exact];
    }

    const needle = (params.query ?? '').trim().toLowerCase();
    if (!needle) {
      return all.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
    }

    const tokens = needle.split(/\s+/).filter((t) => t.length >= 2);
    const scored = all
      .map((item) => {
        const haystack = [
          item.title,
          item.canonicalUrl,
          item.summary,
          item.tags.join(' '),
          item.keyFacts.join(' '),
          item.sections.map((s) => `${s.heading} ${s.excerpt}`).join(' '),
          item.rawExcerpt
        ]
          .join(' ')
          .toLowerCase();

        let score = 0;
        if (haystack.includes(needle)) score += 10;
        for (const tok of tokens) {
          if (haystack.includes(tok)) score += 2;
        }
        return { item, score };
      })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || b.item.updatedAt - a.item.updatedAt);

    return scored.slice(0, limit).map((s) => s.item);
  }

  async getKnowledgePreviewForPage(pageUrl: string): Promise<{
    knowledge: PageKnowledge | null;
    relatedKnowledge: PageKnowledge[];
  }> {
    const graph = await this.ensureLoaded();
    const canonical = canonicalizeUrl(pageUrl);
    const knowledge = graph.knowledgeByUrl[canonical] ?? null;

    const relatedUrls = new Set<string>();
    for (const edge of graph.edges) {
      if (edge.fromUrl === canonical) relatedUrls.add(edge.toUrl);
    }
    for (const item of Object.values(graph.knowledgeByUrl)) {
      if (item.parentUrl && canonicalizeUrl(item.parentUrl) === canonical) {
        relatedUrls.add(item.canonicalUrl);
      }
    }

    const relatedKnowledge: PageKnowledge[] = [];
    for (const url of relatedUrls) {
      const k = graph.knowledgeByUrl[url];
      if (k) relatedKnowledge.push(k);
    }
    relatedKnowledge.sort((a, b) => b.updatedAt - a.updatedAt);

    return { knowledge, relatedKnowledge };
  }

  async clearKnowledge(url?: string): Promise<void> {
    const graph = await this.ensureLoaded();
    if (url) {
      const canonical = canonicalizeUrl(url);
      delete graph.knowledgeByUrl[canonical];
      for (const tab of Object.values(graph.tabs)) {
        if (tab.canonicalUrl === canonical) {
          tab.knowledge = null;
        }
      }
    } else {
      graph.knowledgeByUrl = {};
      for (const tab of Object.values(graph.tabs)) {
        tab.knowledge = null;
      }
    }
    await this.persist();
  }

  async getSharedTabIds(): Promise<number[]> {
    const graph = await this.ensureLoaded();
    return [...(graph.sharedTabIds ?? [])];
  }

  async setSharedTabIds(tabIds: number[]): Promise<void> {
    const graph = await this.ensureLoaded();
    const nextShared = Array.from(
      new Set(tabIds.filter((id): id is number => typeof id === 'number'))
    );
    graph.sharedTabIds = nextShared;

    for (const [k, node] of Object.entries(graph.tabs)) {
      if (!this.isAccessibleInGraph(graph, node.tabId)) {
        delete graph.tabs[k];
      }
    }
    if (graph.activeTabId !== null && !this.isAccessibleInGraph(graph, graph.activeTabId)) {
      graph.activeTabId = null;
    }
    await this.persist();
  }

  async isTabShared(tabId: number): Promise<boolean> {
    const graph = await this.ensureLoaded();
    return (graph.sharedTabIds ?? []).includes(tabId);
  }

  async isTabAccessible(tabId: number): Promise<boolean> {
    const graph = await this.ensureLoaded();
    return this.isAccessibleInGraph(graph, tabId);
  }

  async isTabExcluded(tabId: number): Promise<boolean> {
    return !(await this.isTabAccessible(tabId));
  }

  async setTabShared(
    tabId: number,
    shared: boolean,
    tabMeta?: BrowserTabLike
  ): Promise<void> {
    const graph = await this.ensureLoaded();
    const set = new Set(graph.sharedTabIds ?? []);
    if (shared) {
      set.add(tabId);
      graph.sharedTabIds = Array.from(set);
      if (tabMeta) {
        graph.tabs[String(tabId)] = this.buildTabNodeFromMeta(tabId, tabMeta, graph);
      }
    } else {
      set.delete(tabId);
      graph.sharedTabIds = Array.from(set);
      graph.agentTabGroup.managedTabIds = graph.agentTabGroup.managedTabIds.filter(
        (id) => id !== tabId
      );
      delete graph.tabs[String(tabId)];
      if (graph.activeTabId === tabId) {
        graph.activeTabId = null;
      }
    }
    await this.persist();
    await this.emitChange('tab_sharing_updated', [tabId], [
      {
        tabId,
        changeType: 'tab_updated',
        detail: shared ? `Tab #${tabId} shared with agent` : `Tab #${tabId} access revoked`
      }
    ]);
  }

  async setAllTabsShared(
    shared: boolean,
    exceptTabId?: number,
    openTabs: BrowserTabLike[] = []
  ): Promise<void> {
    const graph = await this.ensureLoaded();
    if (shared) {
      const nextShared = new Set<number>();
      for (const tab of openTabs) {
        if (typeof tab.id !== 'number') continue;
        nextShared.add(tab.id);
      }
      graph.sharedTabIds = Array.from(nextShared);
      graph.openTabCount = openTabs.filter((t) => typeof t.id === 'number').length;
      for (const tab of openTabs) {
        if (typeof tab.id !== 'number') continue;
        graph.tabs[String(tab.id)] = this.buildTabNodeFromMeta(tab.id, tab, graph);
      }
    } else {
      const keepId =
        typeof exceptTabId === 'number' && this.isAccessibleInGraph(graph, exceptTabId)
          ? exceptTabId
          : undefined;
      graph.sharedTabIds = keepId !== undefined ? [keepId] : [];
      graph.agentTabGroup.managedTabIds =
        keepId !== undefined && graph.agentTabGroup.managedTabIds.includes(keepId)
          ? [keepId]
          : [];
      for (const [k, node] of Object.entries(graph.tabs)) {
        if (node.tabId !== keepId) {
          delete graph.tabs[k];
        }
      }
      if (graph.activeTabId !== null && graph.activeTabId !== keepId) {
        graph.activeTabId = null;
      }
    }
    await this.persist();
    await this.emitChange('tab_sharing_bulk_updated', [], [
      {
        tabId: -1,
        changeType: 'tab_updated',
        detail: shared ? 'Shared open tabs with agent' : 'Revoked tab access'
      }
    ]);
  }

  async getCompactGraphSummary(): Promise<{
    activeTabId: number | null;
    agentTabGroup: BrowserStateGraph['agentTabGroup'];
    tabs: Array<{
      tabId: number;
      title: string;
      url: string;
      isActive: boolean;
      isManaged: boolean;
      groupId: number | null;
      parentTabId: number | null;
      lastScannedAt: number | null;
      domNodeCount: number;
      linkCount: number;
      hasKnowledge: boolean;
      knowledgeSummary: string | null;
    }>;
    sharedTabCount: number;
    excludedTabCount: number;
    recentEdges: GraphEdge[];
    storedKnowledgeCount: number;
  }> {
    const graph = await this.ensureLoaded();
    const tabs = Object.values(graph.tabs)
      .filter((t) => this.isAccessibleInGraph(graph, t.tabId))
      .map((t) => ({
        tabId: t.tabId,
        title: t.title,
        url: t.url,
        isActive: t.tabId === graph.activeTabId,
        isManaged: t.isManaged,
        groupId: t.groupId,
        parentTabId: t.parentTabId,
        lastScannedAt: t.lastScannedAt,
        domNodeCount: t.domSubgraph?.stats.keptNodes ?? 0,
        linkCount: t.domSubgraph?.stats.linkCount ?? 0,
        hasKnowledge: Boolean(t.knowledge || graph.knowledgeByUrl[t.canonicalUrl]),
        knowledgeSummary:
          t.knowledge?.summary ?? graph.knowledgeByUrl[t.canonicalUrl]?.summary ?? null
      }));

    const sharedSet = new Set(graph.sharedTabIds ?? []);
    const openCount = Math.max(tabs.length, graph.openTabCount ?? tabs.length);

    return {
      activeTabId:
        graph.activeTabId !== null && this.isAccessibleInGraph(graph, graph.activeTabId)
          ? graph.activeTabId
          : null,
      agentTabGroup: { ...graph.agentTabGroup },
      tabs,
      sharedTabCount: sharedSet.size,
      excludedTabCount: Math.max(0, openCount - sharedSet.size),
      recentEdges: graph.edges.slice(-6).map((e) => ({
        ...e,
        fromUrl: e.fromUrl.length > 140 ? `${e.fromUrl.slice(0, 137)}...` : e.fromUrl,
        toUrl: e.toUrl.length > 140 ? `${e.toUrl.slice(0, 137)}...` : e.toUrl,
        linkText: e.linkText.length > 100 ? `${e.linkText.slice(0, 97)}...` : e.linkText
      })),
      storedKnowledgeCount: Object.keys(graph.knowledgeByUrl).length
    };
  }

  async getGraphSnapshot(): Promise<BrowserStateGraph> {
    const graph = await this.ensureLoaded();
    return structuredClone(graph);
  }
}
