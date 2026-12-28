import { browser } from '../../shared/browser.js';
import { completeExportResponseDetailed } from '../../shared/download.js';
import type {
  ContentToBgMessage,
  ExportSessionsResponse,
  PageKnowledgePreviewResponse,
  TabSharingResponse
} from '../../shared/messages.js';
import type { CardPrefs, UiSnapshot } from '../../shared/types.js';

/**
 * Clean client-side boundary exposing only approved UI <-> Background agent
 * actions, keeping browser extension transport decoupled from React components.
 */
async function sendAgentMessage<T>(message: ContentToBgMessage): Promise<T | null> {
  try {
    return (await browser.runtime.sendMessage(message)) as T;
  } catch {
    return null;
  }
}

export const agentApi = {
  getUiState: () => sendAgentMessage<UiSnapshot>({ type: 'GET_UI_STATE' }),
  runTask: (prompt: string) =>
    sendAgentMessage<UiSnapshot>({ type: 'RUN_AGENT_TASK', prompt }),
  stopTask: () => sendAgentMessage<UiSnapshot>({ type: 'STOP_AGENT_TASK' }),
  clearChat: () => sendAgentMessage<UiSnapshot>({ type: 'CLEAR_CHAT' }),
  createSession: (title?: string) =>
    sendAgentMessage<UiSnapshot>(
      title ? { type: 'NEW_SESSION', title } : { type: 'NEW_SESSION' }
    ),
  switchSession: (sessionId: string) =>
    sendAgentMessage<UiSnapshot>({ type: 'SWITCH_SESSION', sessionId }),
  renameSession: (sessionId: string, title: string) =>
    sendAgentMessage<UiSnapshot>({ type: 'RENAME_SESSION', sessionId, title }),
  deleteSession: (sessionId: string) =>
    sendAgentMessage<UiSnapshot>({ type: 'DELETE_SESSION', sessionId }),
  respondSkillTip: (
    messageId: string,
    skillId: string,
    action: 'accept' | 'dismiss'
  ) =>
    sendAgentMessage<UiSnapshot>({
      type: 'RESPOND_SKILL_TIP',
      messageId,
      skillId,
      action
    }),
  respondBudgetTip: (
    messageId: string,
    nextBudget: number,
    action: 'accept' | 'dismiss'
  ) =>
    sendAgentMessage<UiSnapshot>({
      type: 'RESPOND_BUDGET_TIP',
      messageId,
      nextBudget,
      action
    }),
  deleteSkill: (skillId: string) =>
    sendAgentMessage<UiSnapshot>({ type: 'DELETE_SKILL', skillId }),
  setShowSteps: (showSteps: boolean) =>
    sendAgentMessage<UiSnapshot>({ type: 'TOGGLE_SHOW_STEPS', showSteps }),
  getTabSharing: () =>
    sendAgentMessage<TabSharingResponse>({ type: 'GET_TAB_SHARING' }),
  setTabShared: (tabId: number, shared: boolean) =>
    sendAgentMessage<TabSharingResponse>({ type: 'SET_TAB_SHARED', tabId, shared }),
  setAllTabsShared: (shared: boolean) =>
    sendAgentMessage<TabSharingResponse>({ type: 'SET_ALL_TABS_SHARED', shared }),
  toggleCurrentTabShared: (shared?: boolean) =>
    sendAgentMessage<UiSnapshot>(
      typeof shared === 'boolean'
        ? { type: 'TOGGLE_CURRENT_TAB_SHARED', shared }
        : { type: 'TOGGLE_CURRENT_TAB_SHARED' }
    ),
  getPageKnowledgePreview: (url: string) =>
    sendAgentMessage<PageKnowledgePreviewResponse>({
      type: 'GET_PAGE_KNOWLEDGE_PREVIEW',
      url
    }),
  openOptions: () => sendAgentMessage<{ ok: boolean }>({ type: 'OPEN_OPTIONS' }),
  saveCardPrefs: (prefs: CardPrefs) =>
    sendAgentMessage<{ ok: boolean }>({ type: 'SAVE_CARD_PREFS', prefs }),
  async exportSessionArchive(
    sessionId?: string
  ): Promise<{ ok: boolean; filename?: string; error?: string }> {
    try {
      const res = (await browser.runtime.sendMessage(
        sessionId
          ? { type: 'EXPORT_SESSION', sessionId }
          : { type: 'EXPORT_SESSION' }
      )) as ExportSessionsResponse | null;
      const completed = completeExportResponseDetailed(res);
      if (!completed.ok) {
        return {
          ok: false,
          ...(completed.error ? { error: completed.error } : {})
        };
      }
      return { ok: true, ...(res?.filename ? { filename: res.filename } : {}) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
};
