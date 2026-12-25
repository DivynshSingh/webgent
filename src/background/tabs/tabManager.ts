import { browser, isScriptableUrl } from '../../shared/browser.js';
import type { BgToContentMessage } from '../../shared/messages.js';
import type {
  ActionResult,
  CompressedDomGraph,
  SharedTabEntry
} from '../../shared/types.js';
import { StateGraphStore } from '../graph/stateGraphStore.js';
import type { SessionStore } from '../sessions/sessionStore.js';
import { createTabGroupAdapter, type ITabGroupAdapter } from './tabGroupAdapter.js';

const WEBGENT_TAB_GROUP_TITLE = 'Webgent';

export class TabManager {
  constructor(
    private readonly store: StateGraphStore,
    private readonly sessionStore?: SessionStore,
    private readonly tabGroupAdapter: ITabGroupAdapter = createTabGroupAdapter()
  ) {}

  async syncAllTabs(): Promise<void> {
    const tabs = await browser.tabs.query({});
    await this.store.syncOpenTabs(
      tabs.map((t) => ({
        id: t.id,
        windowId: t.windowId,
        groupId: (t as unknown as { groupId?: number }).groupId,
        active: t.active,
        url: t.url,
        title: t.title,
        status: t.status
      }))
    );
  }

  async ensureContentScriptDetailed(
    tabId: number
  ): Promise<{ ok: boolean; reason?: string }> {
    let tab: Awaited<ReturnType<typeof browser.tabs.get>>;
    try {
      tab = await browser.tabs.get(tabId);
    } catch (err) {
      return {
        ok: false,
        reason: `Tab #${tabId} is unavailable (${err instanceof Error ? err.message : String(err)}).`
      };
    }

    const tabUrl = tab.url || (tab as { pendingUrl?: string }).pendingUrl;
    if (!isScriptableUrl(tabUrl)) {
      return {
        ok: false,
        reason: `Tab #${tabId} has a browser-internal or non-scriptable URL (${tabUrl || 'unknown'}).`
      };
    }

    const isDiscarded =
      Boolean((tab as { discarded?: boolean }).discarded) ||
      tab.status === 'unloaded';
    if (isDiscarded) {
      try {
        await browser.tabs.reload(tabId);
        await this.waitForTabLoad(tabId, 15000);
      } catch (err) {
        return {
          ok: false,
          reason: `Tab #${tabId} (${tabUrl}) was sleeping/discarded and failed to wake: ${
            err instanceof Error ? err.message : String(err)
          }`
        };
      }
    } else if (tab.status === 'loading') {
      await this.waitForTabLoad(tabId, 8000).catch(() => undefined);
    }

    try {
      const pong = (await browser.tabs.sendMessage(tabId, {
        type: 'PING'
      } satisfies BgToContentMessage)) as { ok?: boolean } | undefined;
      if (pong?.ok) return { ok: true };
    } catch {
      // Content script is not active on this tab yet; inject via scripting API.
    }

    try {
      await browser.scripting.executeScript({
        target: { tabId },
        files: ['content.js']
      });
      await delay(100);
      const pong = (await browser.tabs.sendMessage(tabId, {
        type: 'PING'
      } satisfies BgToContentMessage)) as { ok?: boolean } | undefined;
      if (pong?.ok) return { ok: true };
      return {
        ok: false,
        reason: `Tab #${tabId} (${tabUrl}) injected content script but did not answer PING.`
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        reason: `Tab #${tabId} (${tabUrl}) could not be scripted (${msg}). If this is an https site, ensure Webgent has Site Access ("On all sites") in chrome://extensions or wake the tab.`
      };
    }
  }

  async ensureContentScript(tabId: number): Promise<boolean> {
    const res = await this.ensureContentScriptDetailed(tabId);
    return res.ok;
  }

  private async assertTabAccessible(tabId: number): Promise<void> {
    if (!(await this.store.isTabAccessible(tabId))) {
      throw new Error(
        `Tab #${tabId} is not shared with the agent. Enable sharing under Menu -> Settings -> Tab Sharing.`
      );
    }
  }

  async setTabShared(tabId: number, shared: boolean): Promise<void> {
    let tabMeta:
      | {
          id?: number;
          windowId?: number;
          groupId?: number;
          active?: boolean;
          url?: string;
          title?: string;
          status?: string;
        }
      | undefined;

    if (shared) {
      const tab = await browser.tabs.get(tabId).catch(() => undefined);
      if (tab) {
        const meta: {
          id?: number;
          windowId?: number;
          groupId?: number;
          active?: boolean;
          url?: string;
          title?: string;
          status?: string;
        } = {
          active: tab.active
        };
        if (typeof tab.id === 'number') meta.id = tab.id;
        if (typeof tab.windowId === 'number') meta.windowId = tab.windowId;
        const rawGroupId = (tab as unknown as { groupId?: unknown }).groupId;
        if (typeof rawGroupId === 'number') meta.groupId = rawGroupId;
        if (typeof tab.url === 'string') meta.url = tab.url;
        if (typeof tab.title === 'string') meta.title = tab.title;
        if (typeof tab.status === 'string') meta.status = tab.status;
        tabMeta = meta;
      }
    }

    await this.store.setTabShared(tabId, shared, tabMeta);
    if (this.sessionStore) {
      await this.sessionStore.setSharedTabIds(await this.store.getSharedTabIds());
    }
  }

  async setAllTabsShared(shared: boolean, exceptTabId?: number): Promise<void> {
    const openTabs = shared ? await browser.tabs.query({}) : [];
    await this.store.setAllTabsShared(
      shared,
      exceptTabId,
      openTabs.map((t) => ({
        id: t.id,
        windowId: t.windowId,
        groupId: (t as unknown as { groupId?: number }).groupId,
        active: t.active,
        url: t.url,
        title: t.title,
        status: t.status
      }))
    );
    if (this.sessionStore) {
      await this.sessionStore.setSharedTabIds(await this.store.getSharedTabIds());
    }
  }

  async sendToTab<TResponse>(
    tabId: number,
    message: BgToContentMessage
  ): Promise<TResponse> {
    await this.assertTabAccessible(tabId);
    const ready = await this.ensureContentScriptDetailed(tabId);
    if (!ready.ok) {
      throw new Error(ready.reason || `Tab #${tabId} cannot be accessed.`);
    }
    return (await browser.tabs.sendMessage(tabId, message)) as TResponse;
  }

  async getTabSharingList(options?: {
    skipSync?: boolean;
  }): Promise<{ supportsTabGroups: boolean; tabs: SharedTabEntry[] }> {
    if (!options?.skipSync) {
      await this.syncAllTabs();
    }
    const graph = await this.store.getGraphSnapshot();
    const sharedSet = new Set(graph.sharedTabIds ?? []);
    const supportsTabGroups = this.tabGroupAdapter.isSupported();
    const [openTabs, groups] = await Promise.all([
      browser.tabs.query({}),
      supportsTabGroups ? this.tabGroupAdapter.listGroups() : Promise.resolve([])
    ]);

    const groupMap = new Map(groups.map((g) => [g.groupId, g]));

    const tabs = openTabs
      .filter((t) => typeof t.id === 'number')
      .map((t) => {
        const id = t.id!;
        const node = graph.tabs[String(id)];
        const rawGroupId = (t as { groupId?: unknown }).groupId;
        const groupId =
          supportsTabGroups && typeof rawGroupId === 'number' && rawGroupId >= 0
            ? rawGroupId
            : null;
        const groupMeta = groupId !== null ? groupMap.get(groupId) : undefined;

        const entry: SharedTabEntry = {
          tabId: id,
          windowId: t.windowId ?? -1,
          title: t.title || t.url || `Tab #${id}`,
          url: t.url || '',
          active: Boolean(t.active),
          isManaged: Boolean(node?.isManaged),
          shared: sharedSet.has(id)
        };
        if (supportsTabGroups && groupId !== null) {
          entry.groupId = groupId;
          entry.groupTitle = groupMeta?.title || `Group #${groupId}`;
          if (groupMeta?.color) {
            entry.groupColor = groupMeta.color;
          }
        }
        return entry;
      });

    return { supportsTabGroups, tabs };
  }

  async scanTabDomWithArtifacts(
    tabId: number,
    options?: { maxNodes?: number; maxContentChars?: number; includeHtml?: boolean }
  ): Promise<{ graph: CompressedDomGraph; artifactIds: string[] }> {
    await this.assertTabAccessible(tabId);
    const msg: BgToContentMessage = {
      type: 'SCAN_DOM',
      includeHtml: false
    };
    if (options?.maxNodes !== undefined) msg.maxNodes = options.maxNodes;
    if (options?.maxContentChars !== undefined) {
      msg.maxContentChars = options.maxContentChars;
    }

    const res = await this.sendToTab<{
      ok: boolean;
      graph?: CompressedDomGraph;
      error?: string;
    }>(tabId, msg);

    if (!res?.ok || !res.graph) {
      throw new Error(res?.error || `Failed to scan DOM for tab #${tabId}.`);
    }

    await this.store.setTabDomSubgraph(tabId, res.graph);
    return { graph: res.graph, artifactIds: [] };
  }

  async scanTabDom(
    tabId: number,
    options?: { maxNodes?: number; maxContentChars?: number; includeHtml?: boolean }
  ): Promise<CompressedDomGraph> {
    const { graph } = await this.scanTabDomWithArtifacts(tabId, options);
    return graph;
  }

  async runTabAction(tabId: number, message: BgToContentMessage): Promise<ActionResult> {
    if (!(await this.store.isTabAccessible(tabId))) {
      return {
        ok: false,
        message: `Tab #${tabId} is not shared with the agent. Enable sharing under Menu -> Settings -> Tab Sharing.`
      };
    }
    return await this.sendToTab<ActionResult>(tabId, message);
  }

  async openManagedTabInGroup(params: {
    url: string;
    parentTabId: number | null;
    parentUrl: string;
    linkText?: string;
    windowId?: number;
    activate?: boolean;
  }): Promise<{ tabId: number; groupId: number | null }> {
    const createProps: Parameters<typeof browser.tabs.create>[0] = {
      url: params.url,
      active: Boolean(params.activate)
    };
    if (typeof params.windowId === 'number') {
      createProps.windowId = params.windowId;
    }

    const created = await browser.tabs.create(createProps);
    if (typeof created.id !== 'number') {
      throw new Error(`Browser failed to return a tabId for ${params.url}`);
    }

    const tabId = created.id;
    const targetWindowId = created.windowId ?? params.windowId ?? -1;

    await this.store.upsertTab({
      tabId,
      windowId: targetWindowId,
      isManaged: true,
      parentTabId: params.parentTabId,
      url: params.url,
      title: created.title ?? '',
      status: 'loading'
    });

    if (
      params.parentTabId !== null &&
      params.parentUrl &&
      (await this.store.isTabAccessible(params.parentTabId))
    ) {
      await this.store.addEdge({
        fromTabId: params.parentTabId,
        fromUrl: params.parentUrl,
        toTabId: tabId,
        toUrl: params.url,
        linkText: params.linkText ?? params.url,
        relation: 'explored_link'
      });
    }

    const groupId = await this.addTabsToAgentGroup([tabId], targetWindowId);
    return { tabId, groupId };
  }

  async addTabsToAgentGroup(
    tabIds: number[],
    windowId?: number
  ): Promise<number | null> {
    if (tabIds.length === 0 || !this.tabGroupAdapter.isSupported()) {
      return null;
    }

    const currentGroup = await this.store.getAgentTabGroup();
    let existingGroupId: number | undefined;

    if (
      typeof currentGroup.groupId === 'number' &&
      (windowId === undefined || currentGroup.windowId === windowId)
    ) {
      const info = await this.tabGroupAdapter.getGroup(currentGroup.groupId);
      if (info && (windowId === undefined || info.windowId === windowId)) {
        existingGroupId = info.groupId;
      }
    }

    try {
      const groupOpts: { tabIds: number[]; groupId?: number; windowId?: number } = {
        tabIds
      };
      if (existingGroupId !== undefined) {
        groupOpts.groupId = existingGroupId;
      } else if (typeof windowId === 'number' && windowId >= 0) {
        groupOpts.windowId = windowId;
      }

      const groupId = await this.tabGroupAdapter.groupTabs(groupOpts);
      if (typeof groupId === 'number') {
        if (existingGroupId === undefined) {
          await this.tabGroupAdapter.updateGroup(groupId, {
            title: WEBGENT_TAB_GROUP_TITLE,
            color: 'grey',
            collapsed: false
          });
        }
        await this.store.setAgentTabGroup(groupId, windowId ?? null, tabIds);
        return groupId;
      }
    } catch {
      // Tab grouping failed (e.g. window closed or browser restriction); continue gracefully
    }
    return null;
  }

  async waitForTabLoad(tabId: number, timeoutMs = 18000): Promise<void> {
    try {
      const current = await browser.tabs.get(tabId);
      if (current.status === 'complete') {
        await delay(250);
        return;
      }
    } catch {
      throw new Error(`Managed tab #${tabId} no longer exists.`);
    }

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(); // Resolve on timeout so partial DOM can still be inspected
      }, timeoutMs);

      const onUpdated = (
        updatedTabId: number,
        changeInfo: { status?: string }
      ) => {
        if (updatedTabId !== tabId) return;
        if (changeInfo.status === 'complete') {
          if (settled) return;
          settled = true;
          cleanup();
          setTimeout(resolve, 300);
        }
      };

      const onRemoved = (removedTabId: number) => {
        if (removedTabId !== tabId) return;
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`Managed tab #${tabId} was closed before finishing load.`));
      };

      const cleanup = () => {
        clearTimeout(timer);
        browser.tabs.onUpdated.removeListener(onUpdated);
        browser.tabs.onRemoved.removeListener(onRemoved);
      };

      browser.tabs.onUpdated.addListener(onUpdated);
      browser.tabs.onRemoved.addListener(onRemoved);
    });
  }

  async closeManagedTabs(tabIds: number[]): Promise<void> {
    const unique = Array.from(new Set(tabIds));
    for (const tabId of unique) {
      try {
        await browser.tabs.remove(tabId);
      } catch {
        // Tab may already have been closed by user
      }
      await this.store.removeTab(tabId);
    }
  }

  /** Closes a single tab ONLY if it belongs to the agent-managed Webgent tab group. */
  async closeManagedTab(tabId: number): Promise<boolean> {
    const group = await this.store.getAgentTabGroup();
    const graph = await this.store.getGraphSnapshot();
    const node = graph.tabs[String(tabId)];
    const isManaged =
      group.managedTabIds.includes(tabId) || Boolean(node?.isManaged);
    if (!isManaged) {
      return false;
    }
    await this.closeManagedTabs([tabId]);
    return true;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
