import {
  browserTabGroups,
  type TabGroupColor,
  type TabGroupInfo
} from '../../shared/browser.js';

export interface BrowserTabGroupMeta {
  groupId: number;
  windowId: number;
  title: string;
  color: TabGroupColor;
  collapsed: boolean;
}

/**
 * Segregated interface for reading and managing browser tab groups when the
 * host browser exposes non-standard or platform-specific tab-group APIs.
 */
export interface ITabGroupAdapter {
  isSupported(): boolean;
  listGroups(): Promise<BrowserTabGroupMeta[]>;
  getGroup(groupId: number): Promise<BrowserTabGroupMeta | null>;
  groupTabs(options: {
    tabIds: number[];
    groupId?: number;
    windowId?: number;
  }): Promise<number | null>;
  updateGroup(
    groupId: number,
    props: { title?: string; color?: TabGroupColor; collapsed?: boolean }
  ): Promise<BrowserTabGroupMeta | null>;
}

function mapGroupInfo(info: TabGroupInfo): BrowserTabGroupMeta {
  return {
    groupId: info.id,
    windowId: info.windowId,
    title: (info.title ?? '').trim() || `Group #${info.id}`,
    color: info.color,
    collapsed: Boolean(info.collapsed)
  };
}

/**
 * Concrete implementation backed by the Brave / Chromium `tabGroups` and
 * `tabs.group` WebExtension API set via `browserTabGroups`.
 */
export class BraveChromiumTabGroupAdapter implements ITabGroupAdapter {
  isSupported(): boolean {
    return browserTabGroups.isSupported();
  }

  async listGroups(): Promise<BrowserTabGroupMeta[]> {
    if (!this.isSupported()) return [];
    try {
      const groups = await browserTabGroups.queryGroups({});
      return groups.map(mapGroupInfo);
    } catch {
      return [];
    }
  }

  async getGroup(groupId: number): Promise<BrowserTabGroupMeta | null> {
    if (!this.isSupported()) return null;
    try {
      const info = await browserTabGroups.getGroup(groupId);
      return info ? mapGroupInfo(info) : null;
    } catch {
      return null;
    }
  }

  async groupTabs(options: {
    tabIds: number[];
    groupId?: number;
    windowId?: number;
  }): Promise<number | null> {
    if (!this.isSupported()) return null;
    return browserTabGroups.groupTabs(options);
  }

  async updateGroup(
    groupId: number,
    props: { title?: string; color?: TabGroupColor; collapsed?: boolean }
  ): Promise<BrowserTabGroupMeta | null> {
    if (!this.isSupported()) return null;
    const updated = await browserTabGroups.updateGroup(groupId, props);
    return updated ? mapGroupInfo(updated) : null;
  }
}

/**
 * Safe fallback adapter for browsers that do not expose tab-group metadata APIs.
 */
export class NoopTabGroupAdapter implements ITabGroupAdapter {
  isSupported(): boolean {
    return false;
  }
  async listGroups(): Promise<BrowserTabGroupMeta[]> {
    return [];
  }
  async getGroup(): Promise<BrowserTabGroupMeta | null> {
    return null;
  }
  async groupTabs(): Promise<number | null> {
    return null;
  }
  async updateGroup(): Promise<BrowserTabGroupMeta | null> {
    return null;
  }
}

export function createTabGroupAdapter(): ITabGroupAdapter {
  const braveChromium = new BraveChromiumTabGroupAdapter();
  return braveChromium.isSupported() ? braveChromium : new NoopTabGroupAdapter();
}
