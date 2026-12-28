import { useMemo, type RefObject } from 'react';
import { useRecoilCallback } from 'recoil';
import type { ContentToBgMessage, TabSharingResponse } from '../../shared/messages.js';
import type { SharedTabEntry, UiSnapshot } from '../../shared/types.js';
import { agentApi } from './agentApi.js';
import {
  activeEmptyCueAtom,
  cardSizeAtom,
  collapsedGroupKeysAtom,
  collapsedStepMsgIdsAtom,
  currentTabSyncingAtom,
  editingSessionIdAtom,
  expandedStepMsgIdsAtom,
  exportNoticeAtom,
  knowledgePreviewAtom,
  mainViewAtom,
  optimisticCurrentTabSharedAtom,
  optimisticMessagesAtom,
  pendingSyncTabIdsAtom,
  promptDraftAtom,
  sidePanelOpenAtom,
  snapshotAtom,
  supportsTabGroupsAtom,
  tabSharingListAtom,
  type KnowledgePreviewState
} from './state.js';
import { pickEmptyCue } from './styles.js';

export { agentApi };

export async function sendToBg(message: ContentToBgMessage): Promise<unknown> {
  switch (message.type) {
    case 'GET_UI_STATE':
      return agentApi.getUiState();
    case 'RUN_AGENT_TASK':
      return agentApi.runTask(message.prompt);
    case 'STOP_AGENT_TASK':
      return agentApi.stopTask();
    case 'CLEAR_CHAT':
      return agentApi.clearChat();
    case 'NEW_SESSION':
      return agentApi.createSession(message.title);
    case 'SWITCH_SESSION':
      return agentApi.switchSession(message.sessionId);
    case 'RENAME_SESSION':
      return agentApi.renameSession(message.sessionId, message.title);
    case 'DELETE_SESSION':
      return agentApi.deleteSession(message.sessionId);
    case 'RESPOND_SKILL_TIP':
      return agentApi.respondSkillTip(message.messageId, message.skillId, message.action);
    case 'RESPOND_BUDGET_TIP':
      return agentApi.respondBudgetTip(message.messageId, message.nextBudget, message.action);
    case 'DELETE_SKILL':
      return agentApi.deleteSkill(message.skillId);
    case 'TOGGLE_SHOW_STEPS':
      return agentApi.setShowSteps(message.showSteps);
    case 'GET_TAB_SHARING':
      return agentApi.getTabSharing();
    case 'SET_TAB_SHARED':
      return agentApi.setTabShared(message.tabId, message.shared);
    case 'SET_ALL_TABS_SHARED':
      return agentApi.setAllTabsShared(message.shared);
    case 'TOGGLE_CURRENT_TAB_SHARED':
      return agentApi.toggleCurrentTabShared(message.shared);
    case 'GET_PAGE_KNOWLEDGE_PREVIEW':
      return agentApi.getPageKnowledgePreview(message.url);
    case 'OPEN_OPTIONS':
      return agentApi.openOptions();
    case 'SAVE_CARD_PREFS':
      return agentApi.saveCardPrefs(message.prefs);
    default:
      return null;
  }
}

export async function exportSessionArchiveJson(
  _shadowRoot: ShadowRoot | null,
  sessionId?: string
): Promise<{ ok: boolean; filename?: string; error?: string }> {
  return agentApi.exportSessionArchive(sessionId);
}

/**
 * Centralized Recoil action callbacks for the Webgent overlay card.
 * Kept referentially stable so memoized subtrees never re-render needlessly.
 */
export function useWebgentActions(shadowRootRef: RefObject<ShadowRoot | null>) {
  const applyTabSharingResponse = useRecoilCallback(
    ({ snapshot, set }) =>
      (res: TabSharingResponse, confirmedTabIds?: number[]) => {
        const prevPending = snapshot.getLoadable(pendingSyncTabIdsAtom).getValue();
        const nextPendingSet = new Set(prevPending);
        if (confirmedTabIds) {
          for (const id of confirmedTabIds) {
            nextPendingSet.delete(id);
          }
        }
        set(pendingSyncTabIdsAtom, Array.from(nextPendingSet));

        if (typeof res.supportsTabGroups === 'boolean') {
          set(supportsTabGroupsAtom, res.supportsTabGroups);
        }

        const currentTabs = snapshot.getLoadable(tabSharingListAtom).getValue();
        const optimisticStates = new Map<number, boolean>();
        for (const t of currentTabs) {
          if (nextPendingSet.has(t.tabId)) {
            optimisticStates.set(t.tabId, t.shared);
          }
        }

        set(
          tabSharingListAtom,
          res.tabs.map((entry) =>
            optimisticStates.has(entry.tabId)
              ? { ...entry, shared: optimisticStates.get(entry.tabId)! }
              : entry
          )
        );
      },
    []
  );

  const loadTabSharing = useRecoilCallback(
    () => async () => {
      const res = (await sendToBg({ type: 'GET_TAB_SHARING' })) as TabSharingResponse | null;
      if (res?.ok) {
        applyTabSharingResponse(res);
      }
    },
    [applyTabSharingResponse]
  );

  const toggleTabSharingOptimistic = useRecoilCallback(
    ({ snapshot, set }) =>
      (tab: SharedTabEntry) => {
        const targetShared = !tab.shared;
        set(tabSharingListAtom, (prev) =>
          prev.map((item) =>
            item.tabId === tab.tabId ? { ...item, shared: targetShared } : item
          )
        );
        set(pendingSyncTabIdsAtom, (prev) =>
          prev.includes(tab.tabId) ? prev : [...prev, tab.tabId]
        );

        void sendToBg({
          type: 'SET_TAB_SHARED',
          tabId: tab.tabId,
          shared: targetShared
        })
          .then((res) => {
            const r = res as TabSharingResponse | null;
            if (r?.ok) {
              applyTabSharingResponse(r, [tab.tabId]);
            } else {
              const curPending = snapshot.getLoadable(pendingSyncTabIdsAtom).getValue();
              set(
                pendingSyncTabIdsAtom,
                curPending.filter((id) => id !== tab.tabId)
              );
              set(tabSharingListAtom, (prev) =>
                prev.map((item) =>
                  item.tabId === tab.tabId ? { ...item, shared: !targetShared } : item
                )
              );
            }
          })
          .catch(() => {
            set(pendingSyncTabIdsAtom, (prev) => prev.filter((id) => id !== tab.tabId));
            set(tabSharingListAtom, (prev) =>
              prev.map((item) =>
                item.tabId === tab.tabId ? { ...item, shared: !targetShared } : item
              )
            );
          });
      },
    [applyTabSharingResponse]
  );

  const handleBulkTabSharing = useRecoilCallback(
    ({ snapshot, set }) =>
      async (shared: boolean) => {
        const current = snapshot.getLoadable(tabSharingListAtom).getValue();
        const changedIds = current.filter((t) => t.shared !== shared).map((t) => t.tabId);
        const changedSet = new Set(changedIds);

        set(tabSharingListAtom, (prev) =>
          prev.map((t) => (changedSet.has(t.tabId) ? { ...t, shared } : t))
        );
        set(pendingSyncTabIdsAtom, (prev) =>
          Array.from(new Set([...prev, ...changedIds]))
        );

        try {
          const res = (await sendToBg({
            type: 'SET_ALL_TABS_SHARED',
            shared
          })) as TabSharingResponse | null;
          if (res?.ok) {
            applyTabSharingResponse(res, changedIds);
          } else {
            set(pendingSyncTabIdsAtom, (prev) =>
              prev.filter((id) => !changedSet.has(id))
            );
            set(tabSharingListAtom, (prev) =>
              prev.map((t) => (changedSet.has(t.tabId) ? { ...t, shared: !shared } : t))
            );
          }
        } catch {
          set(pendingSyncTabIdsAtom, (prev) => prev.filter((id) => !changedSet.has(id)));
          set(tabSharingListAtom, (prev) =>
            prev.map((t) => (changedSet.has(t.tabId) ? { ...t, shared: !shared } : t))
          );
        }
      },
    [applyTabSharingResponse]
  );

  const toggleGroupCollapsed = useRecoilCallback(
    ({ set }) =>
      (groupKey: string) => {
        set(collapsedGroupKeysAtom, (prev) =>
          prev.includes(groupKey)
            ? prev.filter((k) => k !== groupKey)
            : [...prev, groupKey]
        );
      },
    []
  );

  const applySnapshotFromBg = useRecoilCallback(
    ({ snapshot, set }) =>
      (next: UiSnapshot) => {
        const prevSnap = snapshot.getLoadable(snapshotAtom).getValue();
        // Reset optimistic messages if session changed cleanly
        if (prevSnap && prevSnap.activeSessionId !== next.activeSessionId) {
          set(optimisticMessagesAtom, []);
        } else {
          // Prune optimistics already reflected in server snapshot so atom stays clean
          const currentOpts = snapshot.getLoadable(optimisticMessagesAtom).getValue();
          if (currentOpts.length > 0) {
            let searchFrom = 0;
            const remaining = currentOpts.filter((opt) => {
              const start = Math.max(searchFrom, opt.afterServerIndex);
              for (let i = start; i < next.messages.length; i += 1) {
                if (next.messages[i]!.role === 'user' && next.messages[i]!.text === opt.text) {
                  searchFrom = i + 1;
                  return false;
                }
              }
              return true;
            });
            if (remaining.length !== currentOpts.length) {
              set(optimisticMessagesAtom, remaining);
            }
          }
        }

        set(snapshotAtom, next);
        const mainView = snapshot.getLoadable(mainViewAtom).getValue();
        const pendingIds = snapshot.getLoadable(pendingSyncTabIdsAtom).getValue();
        if (mainView === 'tab-sharing' && pendingIds.length === 0) {
          void loadTabSharing();
        }
      },
    [loadTabSharing]
  );

  const loadKnowledgePreview = useRecoilCallback(
    ({ set }) =>
      async () => {
        set(knowledgePreviewAtom, (prev): KnowledgePreviewState => ({
          ...prev,
          status: 'loading'
        }));
        const res = await agentApi.getPageKnowledgePreview(window.location.href);

        if (!res?.ok) {
          set(knowledgePreviewAtom, { status: 'error' as const, items: [] });
          return;
        }
        const items = [
          ...(res.knowledge ? [res.knowledge] : []),
          ...res.relatedKnowledge.filter((k) => k.canonicalUrl !== res.knowledge?.canonicalUrl)
        ].slice(0, 8);
        set(knowledgePreviewAtom, { status: 'ready' as const, items });
      },
    []
  );

  const submitPrompt = useRecoilCallback(
    ({ snapshot, set }) =>
      async () => {
        const prompt = snapshot.getLoadable(promptDraftAtom).getValue().trim();
        const currentSnap = snapshot.getLoadable(snapshotAtom).getValue();
        if (!prompt || currentSnap?.runState.running) return;

        // Clear composer & show user message instantaneously (<16ms) before background IPC finishes
        const optId = `opt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const baselineLen = currentSnap?.messages.length ?? 0;

        set(promptDraftAtom, '');
        set(optimisticMessagesAtom, (prev) => [
          ...prev,
          {
            id: optId,
            role: 'user' as const,
            text: prompt,
            timestamp: Date.now(),
            afterServerIndex: baselineLen,
            pending: true
          }
        ]);

        const res = (await sendToBg({
          type: 'RUN_AGENT_TASK',
          prompt
        })) as UiSnapshot | null;

        if (res) {
          applySnapshotFromBg(res);
        } else {
          // Drop pending optimistic entry & show offline feedback if extension context invalidated
          set(optimisticMessagesAtom, (prev) => prev.filter((m) => m.id !== optId));
        }
      },
    [applySnapshotFromBg]
  );

  const createNewSession = useRecoilCallback(
    ({ snapshot, set }) =>
      async (closeDrawerAndShowChat = false) => {
        const cue = snapshot.getLoadable(activeEmptyCueAtom).getValue();
        set(activeEmptyCueAtom, pickEmptyCue(cue));
        set(optimisticMessagesAtom, []);
        if (closeDrawerAndShowChat) {
          set(mainViewAtom, 'chat');
          set(sidePanelOpenAtom, false);
        }
        const res = (await sendToBg({ type: 'NEW_SESSION' })) as UiSnapshot | null;
        if (res) {
          applySnapshotFromBg(res);
        }
      },
    [applySnapshotFromBg]
  );

  const clearChat = useRecoilCallback(
    ({ snapshot, set }) =>
      async () => {
        const cue = snapshot.getLoadable(activeEmptyCueAtom).getValue();
        set(activeEmptyCueAtom, pickEmptyCue(cue));
        set(optimisticMessagesAtom, []);
        const res = (await sendToBg({ type: 'CLEAR_CHAT' })) as UiSnapshot | null;
        if (res) {
          applySnapshotFromBg(res);
        }
      },
    [applySnapshotFromBg]
  );

  const switchSession = useRecoilCallback(
    ({ set }) =>
      async (sessionId: string) => {
        set(mainViewAtom, 'chat');
        set(sidePanelOpenAtom, false);
        set(optimisticMessagesAtom, []);
        const res = (await sendToBg({
          type: 'SWITCH_SESSION',
          sessionId
        })) as UiSnapshot | null;
        if (res) {
          applySnapshotFromBg(res);
        }
      },
    [applySnapshotFromBg]
  );

  const deleteSession = useRecoilCallback(
    ({ set }) =>
      async (sessionId: string) => {
        set(optimisticMessagesAtom, []);
        const res = (await sendToBg({
          type: 'DELETE_SESSION',
          sessionId
        })) as UiSnapshot | null;
        if (res) {
          applySnapshotFromBg(res);
        }
      },
    [applySnapshotFromBg]
  );

  const renameSession = useRecoilCallback(
    ({ set }) =>
      (sessionId: string, nextTitle: string, prevTitle: string) => {
        set(editingSessionIdAtom, null);
        const trimmed = nextTitle.replace(/\s+/g, ' ').trim();
        if (!trimmed || trimmed === prevTitle) return;

        set(snapshotAtom, (prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            activeSessionTitle:
              prev.activeSessionId === sessionId ? trimmed : prev.activeSessionTitle,
            sessions: prev.sessions.map((s) =>
              s.sessionId === sessionId ? { ...s, title: trimmed } : s
            )
          };
        });

        void sendToBg({
          type: 'RENAME_SESSION',
          sessionId,
          title: trimmed
        }).then((snap) => {
          if (snap) applySnapshotFromBg(snap as UiSnapshot);
        });
      },
    [applySnapshotFromBg]
  );

  const toggleMessageSteps = useRecoilCallback(
    ({ snapshot, set }) =>
      (msgId: string) => {
        const currentSnap = snapshot.getLoadable(snapshotAtom).getValue();
        const defaultOpen = currentSnap?.settings.showSteps ?? true;
        if (defaultOpen) {
          set(collapsedStepMsgIdsAtom, (prev) =>
            prev.includes(msgId) ? prev.filter((id) => id !== msgId) : [...prev, msgId]
          );
        } else {
          set(expandedStepMsgIdsAtom, (prev) =>
            prev.includes(msgId) ? prev.filter((id) => id !== msgId) : [...prev, msgId]
          );
        }
      },
    []
  );

  const persistSize = useRecoilCallback(
    ({ snapshot }) =>
      async (width?: number, height?: number) => {
        const size = snapshot.getLoadable(cardSizeAtom).getValue();
        await sendToBg({
          type: 'SAVE_CARD_PREFS',
          prefs: {
            expanded: false,
            x: null,
            y: null,
            width: width ?? size.width,
            height: height ?? size.height
          }
        });
      },
    []
  );

  const toggleCurrentTabSharedOptimistic = useRecoilCallback(
    ({ snapshot, set }) =>
      async () => {
        const snap = snapshot.getLoadable(snapshotAtom).getValue();
        const prevOpt = snapshot.getLoadable(optimisticCurrentTabSharedAtom).getValue();
        const currentShared =
          prevOpt !== null ? prevOpt : Boolean(snap?.currentTabShared);
        const targetShared = !currentShared;

        set(optimisticCurrentTabSharedAtom, targetShared);
        set(currentTabSyncingAtom, true);

        const nextSnap = await agentApi.toggleCurrentTabShared(targetShared);
        set(currentTabSyncingAtom, false);
        set(optimisticCurrentTabSharedAtom, null);
        if (nextSnap) {
          applySnapshotFromBg(nextSnap);
        }
      },
    [applySnapshotFromBg]
  );

  const exportSession = useRecoilCallback(
    ({ set }) =>
      async (sessionId?: string) => {
        set(exportNoticeAtom, 'EXPORTING...');
        const result = await exportSessionArchiveJson(shadowRootRef.current, sessionId);
        const failMsg = result.error
          ? `EXPORT ERR: ${result.error.slice(0, 28)}`
          : 'EXPORT FAILED';
        set(exportNoticeAtom, result.ok ? 'EXPORTED JSON' : failMsg);
        window.setTimeout(() => {
          set(exportNoticeAtom, null);
        }, result.ok ? 2500 : 5000);
      },
    [shadowRootRef]
  );

  return useMemo(
    () => ({
      applySnapshotFromBg,
      clearChat,
      createNewSession,
      deleteSession,
      exportSession,
      handleBulkTabSharing,
      loadKnowledgePreview,
      loadTabSharing,
      persistSize,
      renameSession,
      submitPrompt,
      switchSession,
      toggleCurrentTabSharedOptimistic,
      toggleGroupCollapsed,
      toggleMessageSteps,
      toggleTabSharingOptimistic
    }),
    [
      applySnapshotFromBg,
      clearChat,
      createNewSession,
      deleteSession,
      exportSession,
      handleBulkTabSharing,
      loadKnowledgePreview,
      loadTabSharing,
      persistSize,
      renameSession,
      submitPrompt,
      switchSession,
      toggleCurrentTabSharedOptimistic,
      toggleGroupCollapsed,
      toggleMessageSteps,
      toggleTabSharingOptimistic
    ]
  );
}
