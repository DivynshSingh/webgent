import type { Runtime } from 'webextension-polyfill';
import {
  browser,
  browserDownloads,
  isScriptableUrl
} from '../shared/browser.js';
import { buildExportFilename } from '../shared/download.js';
import type {
  BgToContentMessage,
  ContentToBgMessage,
  ExportSessionsResponse,
  OptionsToBgMessage
} from '../shared/messages.js';
import { AgentCoordinator } from './agent/agentLoop.js';
import { defaultParserRegistry } from './agent/parsers/parserRegistry.js';
import { getToolFamilies } from './agent/toolDefinitions.js';
import { StateGraphStore } from './graph/stateGraphStore.js';
import { RoutedLLMClient } from './llm/providerFactory.js';
import { SessionStore } from './sessions/sessionStore.js';
import { SkillStore } from './skills/skillStore.js';
import { ToolSuggestionStore } from './skills/toolSuggestionStore.js';
import {
  getCardPrefs,
  getSettings,
  saveCardPrefs,
  saveSettings
} from './storage/settingsStore.js';
import { TabManager } from './tabs/tabManager.js';
import { DataVaultStore } from './vault/dataVaultStore.js';

const store = new StateGraphStore();
const sessionStore = new SessionStore();
const skillStore = new SkillStore();
const toolSuggestionStore = new ToolSuggestionStore();
const dataVaultStore = new DataVaultStore();
const tabManager = new TabManager(store, sessionStore);
const llmClient = new RoutedLLMClient();
const coordinator = new AgentCoordinator(
  store,
  tabManager,
  llmClient,
  sessionStore,
  skillStore,
  toolSuggestionStore,
  dataVaultStore
);

// Hydrate initial state graph and active session allowlist whenever service worker boots
void sessionStore.ensureLoaded().then(async (session) => {
  await store.setSharedTabIds(session.sharedTabIds);
  await tabManager.syncAllTabs();
});

browser.runtime.onInstalled.addListener(() => {
  void tabManager.syncAllTabs();
});

browser.tabs.onCreated.addListener((tab) => {
  if (typeof tab.id !== 'number') return;
  void store.upsertTab({
    tabId: tab.id,
    windowId: tab.windowId ?? -1,
    groupId: (tab as unknown as { groupId?: number }).groupId ?? null,
    url: tab.url ?? '',
    title: tab.title ?? '',
    status: tab.status === 'loading' ? 'loading' : 'ready'
  });
});

browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const tabUrl = changeInfo.url ?? tab.url ?? '';
  void store.upsertTab({
    tabId,
    windowId: tab.windowId ?? -1,
    groupId: (tab as unknown as { groupId?: number }).groupId ?? null,
    url: tabUrl,
    title: changeInfo.title ?? tab.title ?? '',
    status: changeInfo.status === 'loading' ? 'loading' : 'ready'
  });

  if (
    changeInfo.status === 'complete' &&
    tab.active &&
    isScriptableUrl(tabUrl) &&
    coordinator.isRunning()
  ) {
    void (async () => {
      const snap = await coordinator.getUiSnapshot(tabUrl, tabId);
      await browser.tabs
        .sendMessage(tabId, {
          type: 'UI_STATE_SYNC',
          snapshot: snap
        } satisfies BgToContentMessage)
        .catch(() => undefined);
    })();
  }
});

browser.tabs.onRemoved.addListener((tabId) => {
  void store.removeTab(tabId);
});

async function syncActiveTabsUi(): Promise<void> {
  const activeTabs = await browser.tabs.query({ active: true });
  await Promise.all(
    activeTabs
      .filter((t) => typeof t.id === 'number' && isScriptableUrl(t.url))
      .map(async (t) => {
        const snap = await coordinator.getUiSnapshot(t.url, t.id);
        await browser.tabs
          .sendMessage(t.id!, {
            type: 'UI_STATE_SYNC',
            snapshot: snap
          } satisfies BgToContentMessage)
          .catch(() => undefined);
      })
  );
}

browser.tabs.onActivated.addListener((activeInfo) => {
  void (async () => {
    await store.setActiveTab(activeInfo.tabId);
    const tab = await browser.tabs.get(activeInfo.tabId).catch(() => null);
    if (tab && isScriptableUrl(tab.url)) {
      const snap = await coordinator.getUiSnapshot(tab.url, activeInfo.tabId);
      await browser.tabs
        .sendMessage(activeInfo.tabId, {
          type: 'UI_STATE_SYNC',
          snapshot: snap
        } satisfies BgToContentMessage)
        .catch(() => undefined);
    }
  })();
});

browser.action.onClicked.addListener((tab) => {
  void (async () => {
    if (typeof tab.id === 'number' && isScriptableUrl(tab.url)) {
      try {
        const ready = await tabManager.ensureContentScript(tab.id);
        if (ready) {
          await browser.tabs.sendMessage(tab.id, {
            type: 'TOGGLE_CARD'
          } satisfies BgToContentMessage);
          const snap = await coordinator.getUiSnapshot(tab.url, tab.id);
          await browser.tabs.sendMessage(tab.id, {
            type: 'UI_STATE_SYNC',
            snapshot: snap
          } satisfies BgToContentMessage);
          return;
        }
      } catch {
        // Fall through to options page if page restricts injection
      }
    }
    await browser.runtime.openOptionsPage();
  })();
});

export function isPrivilegedExtensionSender(sender: Runtime.MessageSender): boolean {
  if (sender.id && sender.id !== browser.runtime.id) return false;
  const baseUrl = browser.runtime.getURL('');
  if (sender.url && sender.url.startsWith(baseUrl)) {
    return true;
  }
  const origin = (sender as { origin?: string | undefined }).origin;
  try {
    return Boolean(origin && origin === new URL(baseUrl).origin);
  } catch {
    return false;
  }
}

async function handleSessionExport(
  sessionId?: string,
  allowOptionsTabFallback = false
): Promise<ExportSessionsResponse> {
  const filename = buildExportFilename(sessionId);
  try {
    const archive = await sessionStore.exportArchive(sessionId);
    const dl = await browserDownloads.downloadJsonDetailed(filename, archive);
    if (dl.ok) {
      return { ok: true, filename, downloaded: true };
    }

    // Large archives exceed runtime IPC caps; hand off to extension options page for Blob download.
    if (allowOptionsTabFallback && JSON.stringify(archive).length > 12 * 1024 * 1024) {
      const query = sessionId
        ? `?exportSession=${encodeURIComponent(sessionId)}`
        : '?exportSession=all';
      const url = browser.runtime.getURL(`src/options/options.html${query}`);
      await browser.tabs.create({ url, active: true });
      return { ok: true, filename, downloaded: true, deferredToOptions: true };
    }

    return {
      ok: true,
      filename,
      downloaded: false,
      archive,
      ...(dl.error ? { error: dl.error } : {})
    };
  } catch (err) {
    return {
      ok: false,
      filename,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

browser.runtime.onMessage.addListener((rawMsg: unknown, sender: Runtime.MessageSender) => {
  if (!rawMsg || typeof rawMsg !== 'object' || !('type' in rawMsg)) {
    return undefined;
  }

  const msg = rawMsg as ContentToBgMessage | OptionsToBgMessage;

  switch (msg.type) {
    // --- Content Script UI <-> Background ---
    case 'GET_UI_STATE':
      return coordinator.getUiSnapshot(sender.tab?.url, sender.tab?.id);

    case 'RUN_AGENT_TASK': {
      const senderTabInfo: { id?: number; windowId?: number; url?: string } = {};
      if (typeof sender.tab?.id === 'number') senderTabInfo.id = sender.tab.id;
      if (typeof sender.tab?.windowId === 'number') {
        senderTabInfo.windowId = sender.tab.windowId;
      }
      if (typeof sender.tab?.url === 'string') senderTabInfo.url = sender.tab.url;
      return coordinator.runTask(msg.prompt, senderTabInfo);
    }

    case 'STOP_AGENT_TASK':
      return coordinator.stopActiveTask();

    case 'CLEAR_CHAT':
      return coordinator.clearChat();

    case 'NEW_SESSION':
      return coordinator.createNewSession(msg.title);

    case 'SWITCH_SESSION':
      return coordinator.switchSession(msg.sessionId);

    case 'DELETE_SESSION':
      return coordinator.deleteSession(msg.sessionId);

    case 'RENAME_SESSION':
      return coordinator.renameSession(msg.sessionId, msg.title);

    case 'EXPORT_SESSION':
      return handleSessionExport(msg.sessionId, true);

    case 'RESPOND_SKILL_TIP':
      return coordinator.respondToSkillTip(msg.messageId, msg.skillId, msg.action);

    case 'RESPOND_BUDGET_TIP': {
      const senderTabInfo: { id?: number; windowId?: number; url?: string } = {};
      if (typeof sender.tab?.id === 'number') senderTabInfo.id = sender.tab.id;
      if (typeof sender.tab?.windowId === 'number') {
        senderTabInfo.windowId = sender.tab.windowId;
      }
      if (typeof sender.tab?.url === 'string') senderTabInfo.url = sender.tab.url;
      return coordinator.respondToBudgetTip(
        msg.messageId,
        msg.nextBudget,
        msg.action,
        senderTabInfo
      );
    }

    case 'DELETE_SKILL':
      return coordinator.deleteSkill(msg.skillId);

    case 'TOGGLE_SHOW_STEPS':
      return (async () => {
        await saveSettings({ showSteps: msg.showSteps });
        const snap = await coordinator.getUiSnapshot(sender.tab?.url, sender.tab?.id);
        await syncActiveTabsUi();
        return snap;
      })();

    case 'GET_TAB_SHARING':
      return (async () => {
        const res = await tabManager.getTabSharingList();
        return {
          ok: true,
          supportsTabGroups: res.supportsTabGroups,
          tabs: res.tabs
        };
      })();

    case 'TOGGLE_CURRENT_TAB_SHARED':
      return (async () => {
        const tabId = sender.tab?.id;
        if (typeof tabId !== 'number' || !isScriptableUrl(sender.tab?.url)) {
          return coordinator.getUiSnapshot(sender.tab?.url, tabId);
        }
        const currentlyShared = await store.isTabShared(tabId);
        const nextShared =
          typeof msg.shared === 'boolean' ? msg.shared : !currentlyShared;
        await tabManager.setTabShared(tabId, nextShared);
        const snap = await coordinator.getUiSnapshot(sender.tab?.url, tabId);
        void syncActiveTabsUi();
        return snap;
      })();

    case 'SET_TAB_SHARED':
      return (async () => {
        await tabManager.setTabShared(msg.tabId, msg.shared);
        const res = await tabManager.getTabSharingList({ skipSync: true });
        void syncActiveTabsUi();
        return {
          ok: true,
          supportsTabGroups: res.supportsTabGroups,
          tabs: res.tabs
        };
      })();

    case 'SET_ALL_TABS_SHARED':
      return (async () => {
        await tabManager.setAllTabsShared(msg.shared, msg.exceptTabId);
        const res = await tabManager.getTabSharingList({ skipSync: true });
        void syncActiveTabsUi();
        return {
          ok: true,
          supportsTabGroups: res.supportsTabGroups,
          tabs: res.tabs
        };
      })();

    case 'CLEAR_KNOWLEDGE':
      return (async () => {
        await store.clearKnowledge(msg.url);
        return coordinator.getUiSnapshot(sender.tab?.url, sender.tab?.id);
      })();

    case 'GET_PAGE_KNOWLEDGE_PREVIEW':
      return (async () => {
        const preview = await store.getKnowledgePreviewForPage(msg.url);
        return { ok: true, ...preview };
      })();

    case 'OPEN_OPTIONS':
      return browser.runtime.openOptionsPage().then(() => ({ ok: true }));

    case 'GET_CARD_PREFS':
      return getCardPrefs();

    case 'SAVE_CARD_PREFS':
      return saveCardPrefs(msg.prefs);

    // --- Privileged Options Page Only (never exposed to content scripts) ---
    case 'GET_SETTINGS':
      if (!isPrivilegedExtensionSender(sender)) {
        return Promise.reject(new Error('Unauthorized: settings access restricted to extension origin.'));
      }
      return getSettings();

    case 'SAVE_SETTINGS':
      if (!isPrivilegedExtensionSender(sender)) {
        return Promise.reject(new Error('Unauthorized: settings mutation restricted to extension origin.'));
      }
      return (async () => {
        const updated = await saveSettings(msg.settings);
        void syncActiveTabsUi();
        return updated;
      })();

    case 'GET_GRAPH_SUMMARY':
      if (!isPrivilegedExtensionSender(sender)) {
        return Promise.reject(new Error('Unauthorized: graph access restricted to extension origin.'));
      }
      return (async () => {
        await tabManager.syncAllTabs();
        const graph = await store.getGraphSnapshot();
        return { ok: true, graph };
      })();

    case 'CLEAR_ALL_KNOWLEDGE':
      if (!isPrivilegedExtensionSender(sender)) {
        return Promise.reject(new Error('Unauthorized'));
      }
      return store.clearKnowledge().then(() => ({ ok: true }));

    case 'DELETE_KNOWLEDGE_URL':
      if (!isPrivilegedExtensionSender(sender)) {
        return Promise.reject(new Error('Unauthorized'));
      }
      return store.clearKnowledge(msg.url).then(() => ({ ok: true }));

    case 'GET_SESSIONS_LIST':
      if (!isPrivilegedExtensionSender(sender)) {
        return Promise.reject(new Error('Unauthorized'));
      }
      return sessionStore.listSessions().then((res) => ({ ok: true, ...res }));

    case 'CREATE_SESSION_OPT':
      if (!isPrivilegedExtensionSender(sender)) {
        return Promise.reject(new Error('Unauthorized'));
      }
      return coordinator.createNewSession(msg.title).then(() => sessionStore.listSessions());

    case 'SWITCH_SESSION_OPT':
      if (!isPrivilegedExtensionSender(sender)) {
        return Promise.reject(new Error('Unauthorized'));
      }
      return coordinator.switchSession(msg.sessionId).then(() => sessionStore.listSessions());

    case 'DELETE_SESSION_OPT':
      if (!isPrivilegedExtensionSender(sender)) {
        return Promise.reject(new Error('Unauthorized'));
      }
      return coordinator.deleteSession(msg.sessionId).then(() => sessionStore.listSessions());

    case 'RENAME_SESSION_OPT':
      if (!isPrivilegedExtensionSender(sender)) {
        return Promise.reject(new Error('Unauthorized'));
      }
      return coordinator
        .renameSession(msg.sessionId, msg.title)
        .then(() => sessionStore.listSessions());

    case 'EXPORT_SESSIONS_OPT':
      if (!isPrivilegedExtensionSender(sender)) {
        return Promise.reject(new Error('Unauthorized'));
      }
      return handleSessionExport(msg.sessionId, false);

    case 'FLUSH_SESSIONS_OPT':
      if (!isPrivilegedExtensionSender(sender)) {
        return Promise.reject(new Error('Unauthorized'));
      }
      return sessionStore.flush().then(() => ({ ok: true }));

    case 'GET_CAPABILITIES':
      if (!isPrivilegedExtensionSender(sender)) {
        return Promise.reject(new Error('Unauthorized'));
      }
      return Promise.all([
        skillStore.getAvailableStrategies(),
        toolSuggestionStore.listSuggestions(false)
      ]).then(([skills, suggestions]) => ({
        ok: true,
        toolFamilies: getToolFamilies(),
        parsers: defaultParserRegistry.getCapabilities(),
        skills,
        suggestions
      }));

    case 'RESPOND_TOOL_SUGGESTION':
      if (!isPrivilegedExtensionSender(sender)) {
        return Promise.reject(new Error('Unauthorized'));
      }
      return toolSuggestionStore
        .respond(msg.suggestionId, msg.action)
        .then((suggestions) => ({ ok: true, suggestions }));

    case 'GET_VAULT_ENTRIES':
      if (!isPrivilegedExtensionSender(sender)) {
        return Promise.reject(new Error('Unauthorized'));
      }
      return (async () => {
        const entries = await dataVaultStore.listMeta();
        const fileSchemeAllowed = await (
          browser as unknown as {
            extension?: { isAllowedFileSchemeAccess?: () => Promise<boolean> };
          }
        ).extension
          ?.isAllowedFileSchemeAccess?.()
          .catch(() => undefined);
        return {
          ok: true,
          entries,
          ...(typeof fileSchemeAllowed === 'boolean' ? { fileSchemeAllowed } : {})
        };
      })();

    case 'SAVE_VAULT_TEXT_ENTRY':
      if (!isPrivilegedExtensionSender(sender)) {
        return Promise.reject(new Error('Unauthorized'));
      }
      return dataVaultStore
        .saveTextEntry({
          ...(msg.uuid ? { uuid: msg.uuid } : {}),
          label: msg.label,
          desc: msg.desc,
          tags: msg.tags,
          value: msg.value
        })
        .then((entry) => ({ ok: true, entry }));

    case 'SAVE_VAULT_FILE_ENTRY':
      if (!isPrivilegedExtensionSender(sender)) {
        return Promise.reject(new Error('Unauthorized'));
      }
      return dataVaultStore
        .saveFileEntry({
          ...(msg.uuid ? { uuid: msg.uuid } : {}),
          label: msg.label,
          desc: msg.desc,
          tags: msg.tags,
          ...(msg.fileName ? { fileName: msg.fileName } : {}),
          ...(msg.mimeType ? { mimeType: msg.mimeType } : {}),
          ...(typeof msg.fileSize === 'number' ? { fileSize: msg.fileSize } : {}),
          ...(msg.bytesBase64 ? { bytesBase64: msg.bytesBase64 } : {}),
          ...(msg.localPath ? { localPath: msg.localPath } : {})
        })
        .then((entry) => ({ ok: true, entry }));

    case 'REVEAL_VAULT_ENTRY':
      if (!isPrivilegedExtensionSender(sender)) {
        return Promise.reject(new Error('Unauthorized'));
      }
      return dataVaultStore.revealForOptions(msg.uuid).then((revealed) => ({
        ok: Boolean(revealed),
        revealed
      }));

    case 'DELETE_VAULT_ENTRY':
      if (!isPrivilegedExtensionSender(sender)) {
        return Promise.reject(new Error('Unauthorized'));
      }
      return dataVaultStore.deleteEntry(msg.uuid).then((deleted) => ({ ok: deleted }));

    case 'CLEAR_VAULT':
      if (!isPrivilegedExtensionSender(sender)) {
        return Promise.reject(new Error('Unauthorized'));
      }
      return dataVaultStore.clear().then(() => ({ ok: true }));

    default:
      return undefined;
  }
});
