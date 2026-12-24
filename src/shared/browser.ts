import browser from 'webextension-polyfill';

export type TabGroupColor =
  | 'grey'
  | 'blue'
  | 'red'
  | 'yellow'
  | 'green'
  | 'pink'
  | 'purple'
  | 'cyan'
  | 'orange';

export interface TabGroupInfo {
  id: number;
  windowId: number;
  collapsed: boolean;
  color: TabGroupColor;
  title?: string;
}

interface TabGroupCapableTabs {
  group?: (options: {
    tabIds: number | number[];
    groupId?: number;
    createProperties?: { windowId?: number };
  }) => Promise<number>;
  ungroup?: (tabIds: number | number[]) => Promise<void>;
}

interface TabGroupsNamespace {
  get?: (groupId: number) => Promise<TabGroupInfo>;
  query?: (queryInfo: { windowId?: number; title?: string }) => Promise<TabGroupInfo[]>;
  update?: (
    groupId: number,
    updateProperties: {
      collapsed?: boolean;
      color?: TabGroupColor;
      title?: string;
    }
  ) => Promise<TabGroupInfo>;
}

function getGlobalBrowserNamespace(): {
  tabs?: Record<string, unknown>;
  tabGroups?: Record<string, unknown>;
  downloads?: Record<string, unknown>;
} {
  const g = globalThis as unknown as {
    browser?: {
      tabs?: Record<string, unknown>;
      tabGroups?: Record<string, unknown>;
      downloads?: Record<string, unknown>;
    };
    chrome?: {
      tabs?: Record<string, unknown>;
      tabGroups?: Record<string, unknown>;
      downloads?: Record<string, unknown>;
    };
  };
  return g.browser ?? g.chrome ?? {};
}

function promisifyMethod<TArgs extends unknown[], TResult>(
  ctx: unknown,
  fn: ((...args: [...TArgs, (result: TResult) => void]) => unknown) | undefined
): ((...args: TArgs) => Promise<TResult>) | null {
  if (typeof fn !== 'function') return null;
  return (...args: TArgs) =>
    new Promise<TResult>((resolve, reject) => {
      try {
        const maybePromise = fn.call(ctx, ...args, (result: TResult) => {
          const lastErr = (
            globalThis as unknown as { chrome?: { runtime?: { lastError?: { message?: string } } } }
          ).chrome?.runtime?.lastError;
          if (lastErr?.message) {
            reject(new Error(lastErr.message));
            return;
          }
          resolve(result);
        });
        if (
          maybePromise &&
          typeof (maybePromise as PromiseLike<TResult>).then === 'function'
        ) {
          (maybePromise as Promise<TResult>).then(resolve, reject);
        }
      } catch (error) {
        reject(error);
      }
    });
}

/**
 * Standard Promise-based `browser` API export backed by `webextension-polyfill`,
 * keeping all extension modules strictly on the cross-browser `browser.*` surface.
 */
export { browser };

/**
 * Cross-browser wrapper for `browser.tabs.group` and `browser.tabGroups.*`.
 * Falls back gracefully when running in environments without native tab groups.
 */
export const browserTabGroups = {
  isSupported(): boolean {
    const polyfilledTabs = browser.tabs as unknown as TabGroupCapableTabs;
    const polyfilledGroups = (browser as unknown as { tabGroups?: TabGroupsNamespace })
      .tabGroups;
    if (typeof polyfilledTabs?.group === 'function' && polyfilledGroups?.update) {
      return true;
    }
    const raw = getGlobalBrowserNamespace();
    return (
      typeof raw.tabs?.group === 'function' &&
      typeof raw.tabGroups?.update === 'function'
    );
  },

  async groupTabs(options: {
    tabIds: number[];
    groupId?: number;
    windowId?: number;
  }): Promise<number | null> {
    if (options.tabIds.length === 0) return null;

    const polyfilledTabs = browser.tabs as unknown as TabGroupCapableTabs;
    if (typeof polyfilledTabs?.group === 'function') {
      const groupParams: {
        tabIds: number[];
        groupId?: number;
        createProperties?: { windowId?: number };
      } = { tabIds: options.tabIds };
      if (typeof options.groupId === 'number') {
        groupParams.groupId = options.groupId;
      } else if (typeof options.windowId === 'number') {
        groupParams.createProperties = { windowId: options.windowId };
      }
      return polyfilledTabs.group(groupParams);
    }

    const raw = getGlobalBrowserNamespace();
    const wrapped = promisifyMethod<
      [
        {
          tabIds: number[];
          groupId?: number;
          createProperties?: { windowId?: number };
        }
      ],
      number
    >(raw.tabs, raw.tabs?.group as never);

    if (!wrapped) return null;
    const groupParams: {
      tabIds: number[];
      groupId?: number;
      createProperties?: { windowId?: number };
    } = { tabIds: options.tabIds };
    if (typeof options.groupId === 'number') {
      groupParams.groupId = options.groupId;
    } else if (typeof options.windowId === 'number') {
      groupParams.createProperties = { windowId: options.windowId };
    }
    return wrapped(groupParams);
  },

  async updateGroup(
    groupId: number,
    props: { title?: string; color?: TabGroupColor; collapsed?: boolean }
  ): Promise<TabGroupInfo | null> {
    const polyfilledGroups = (browser as unknown as { tabGroups?: TabGroupsNamespace })
      .tabGroups;
    if (typeof polyfilledGroups?.update === 'function') {
      return polyfilledGroups.update(groupId, props);
    }

    const raw = getGlobalBrowserNamespace();
    const wrapped = promisifyMethod<
      [number, { title?: string; color?: TabGroupColor; collapsed?: boolean }],
      TabGroupInfo
    >(raw.tabGroups, raw.tabGroups?.update as never);
    if (!wrapped) return null;
    return wrapped(groupId, props);
  },

  async getGroup(groupId: number): Promise<TabGroupInfo | null> {
    const polyfilledGroups = (browser as unknown as { tabGroups?: TabGroupsNamespace })
      .tabGroups;
    if (typeof polyfilledGroups?.get === 'function') {
      return polyfilledGroups.get(groupId);
    }

    const raw = getGlobalBrowserNamespace();
    const wrapped = promisifyMethod<[number], TabGroupInfo>(
      raw.tabGroups,
      raw.tabGroups?.get as never
    );
    if (!wrapped) return null;
    return wrapped(groupId);
  },

  async queryGroups(queryInfo: {
    windowId?: number;
    title?: string;
  } = {}): Promise<TabGroupInfo[]> {
    const polyfilledGroups = (browser as unknown as { tabGroups?: TabGroupsNamespace })
      .tabGroups;
    if (typeof polyfilledGroups?.query === 'function') {
      return polyfilledGroups.query(queryInfo);
    }

    const raw = getGlobalBrowserNamespace();
    const wrapped = promisifyMethod<
      [{ windowId?: number; title?: string }],
      TabGroupInfo[]
    >(raw.tabGroups, raw.tabGroups?.query as never);
    if (!wrapped) return [];
    return wrapped(queryInfo);
  }
};

const MAX_DATA_URL_RAW_BYTES = 1_200_000;

export interface DownloadAttemptResult {
  ok: boolean;
  error?: string;
}

interface DownloadOptions {
  url: string;
  filename: string;
  saveAs: boolean;
  conflictAction?: 'uniquify' | 'overwrite' | 'prompt';
}

function resolveDownloadFn(): ((options: DownloadOptions) => Promise<number>) | null {
  const polyfilledDownloads = (
    browser as unknown as {
      downloads?: {
        download?: (options: DownloadOptions) => Promise<number>;
      };
    }
  ).downloads;

  if (typeof polyfilledDownloads?.download === 'function') {
    return (opts) => polyfilledDownloads.download!(opts);
  }

  const raw = getGlobalBrowserNamespace();
  return promisifyMethod<[DownloadOptions], number>(
    raw.downloads,
    raw.downloads?.download as never
  );
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x4000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export const browserDownloads = {
  /** Triggers `browser.downloads.download` for a data or extension blob URL. */
  async downloadUrlDetailed(
    url: string,
    filename: string
  ): Promise<DownloadAttemptResult> {
    try {
      const downloadFn = resolveDownloadFn();
      if (!downloadFn) {
        return { ok: false, error: 'downloads API unavailable' };
      }

      const opts: DownloadOptions = {
        url,
        filename,
        saveAs: false,
        conflictAction: 'uniquify'
      };

      try {
        const id = await downloadFn(opts);
        return typeof id === 'number'
          ? { ok: true }
          : { ok: false, error: 'downloads API returned invalid id' };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        // Retry once without conflictAction on browsers/wrappers that disallow it
        if (/conflictAction/i.test(message)) {
          const fallbackId = await downloadFn({ url, filename, saveAs: false });
          return typeof fallbackId === 'number'
            ? { ok: true }
            : { ok: false, error: 'downloads API returned invalid id' };
        }
        return { ok: false, error: message };
      }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },

  async downloadUrl(url: string, filename: string): Promise<boolean> {
    const res = await this.downloadUrlDetailed(url, filename);
    return res.ok;
  },

  /** Encodes JSON within Chromium's data URL size cap and invokes browser downloads. */
  async downloadJsonDetailed(
    filename: string,
    payload: unknown
  ): Promise<DownloadAttemptResult> {
    try {
      const encoder = new TextEncoder();
      let bytes = encoder.encode(JSON.stringify(payload, null, 2));
      if (bytes.byteLength > MAX_DATA_URL_RAW_BYTES) {
        bytes = encoder.encode(JSON.stringify(payload));
      }
      if (bytes.byteLength > MAX_DATA_URL_RAW_BYTES) {
        return { ok: false, error: 'Archive exceeds data URL limit' };
      }
      const url = `data:application/json;base64,${bytesToBase64(bytes)}`;
      return await this.downloadUrlDetailed(url, filename);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },

  async downloadJson(filename: string, payload: unknown): Promise<boolean> {
    const res = await this.downloadJsonDetailed(filename, payload);
    return res.ok;
  }
};

/**
 * Normalizes a URL for knowledge/state-node indexing by stripping `#hash` fragments
 * while preserving origin, path, and query parameters.
 */
export function canonicalizeUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return rawUrl.split('#')[0] ?? rawUrl;
  }
}

export function isScriptableUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  return (
    rawUrl.startsWith('http://') ||
    rawUrl.startsWith('https://') ||
    rawUrl.startsWith('file://')
  );
}
