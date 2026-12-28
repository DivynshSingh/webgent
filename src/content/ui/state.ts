import { atom, selector } from 'recoil';
import { getProviderDescriptor } from '../../shared/llmProviders.js';
import type {
  AgentSessionMeta,
  ChatMessage,
  ExecutedStep,
  PageKnowledge,
  PlanNode,
  SharedTabEntry,
  ToolStrategy,
  UiSnapshot
} from '../../shared/types.js';
import { DEFAULT_CARD_PREFS, pickEmptyCue } from './styles.js';

export interface HighlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface KnowledgePreviewState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  items: PageKnowledge[];
}

export interface OptimisticChatMessage extends ChatMessage {
  afterServerIndex: number;
  pending: boolean;
}

export const snapshotAtom = atom<UiSnapshot | null>({
  key: 'webgent/snapshot',
  default: null
});

export const expandedAtom = atom<boolean>({
  key: 'webgent/expanded',
  default: DEFAULT_CARD_PREFS.expanded
});

export const cardSizeAtom = atom<{ width: number; height: number }>({
  key: 'webgent/cardSize',
  default: {
    width: DEFAULT_CARD_PREFS.width,
    height: DEFAULT_CARD_PREFS.height
  }
});

export const cardPosAtom = atom<{ x: number | null; y: number | null }>({
  key: 'webgent/cardPos',
  default: {
    x: DEFAULT_CARD_PREFS.x,
    y: DEFAULT_CARD_PREFS.y
  }
});

export const tvPosAtom = atom<{ x: number | null; y: number | null }>({
  key: 'webgent/tvPos',
  default: {
    x: null,
    y: null
  }
});

export const tvRelInCardAtom = atom<{ dx: number; dy: number } | null>({
  key: 'webgent/tvRelInCard',
  default: null
});

export const sidePanelOpenAtom = atom<boolean>({
  key: 'webgent/sidePanelOpen',
  default: false
});

export const mainViewAtom = atom<'chat' | 'tab-sharing'>({
  key: 'webgent/mainView',
  default: 'chat'
});

export const activeDrawerAtom = atom<'none' | 'mem' | 'plan' | 'skills'>({
  key: 'webgent/activeDrawer',
  default: 'none'
});

export const activeEmptyCueAtom = atom<string>({
  key: 'webgent/activeEmptyCue',
  default: pickEmptyCue()
});

export const promptDraftAtom = atom<string>({
  key: 'webgent/promptDraft',
  default: ''
});

export const optimisticMessagesAtom = atom<OptimisticChatMessage[]>({
  key: 'webgent/optimisticMessages',
  default: []
});

export const tabSharingListAtom = atom<SharedTabEntry[]>({
  key: 'webgent/tabSharingList',
  default: []
});

export const supportsTabGroupsAtom = atom<boolean>({
  key: 'webgent/supportsTabGroups',
  default: false
});

export const pendingSyncTabIdsAtom = atom<number[]>({
  key: 'webgent/pendingSyncTabIds',
  default: []
});

export const collapsedGroupKeysAtom = atom<string[]>({
  key: 'webgent/collapsedGroupKeys',
  default: []
});

export const tabSearchQueryAtom = atom<string>({
  key: 'webgent/tabSearchQuery',
  default: ''
});

export const sessionSearchQueryAtom = atom<string>({
  key: 'webgent/sessionSearchQuery',
  default: ''
});

export const editingSessionIdAtom = atom<string | null>({
  key: 'webgent/editingSessionId',
  default: null
});

export const expandedStepMsgIdsAtom = atom<string[]>({
  key: 'webgent/expandedStepMsgIds',
  default: []
});

export const collapsedStepMsgIdsAtom = atom<string[]>({
  key: 'webgent/collapsedStepMsgIds',
  default: []
});

export const highlightsAtom = atom<HighlightRect[]>({
  key: 'webgent/highlights',
  default: []
});

export const knowledgePreviewAtom = atom<KnowledgePreviewState>({
  key: 'webgent/knowledgePreview',
  default: { status: 'idle', items: [] }
});

export const exportNoticeAtom = atom<string | null>({
  key: 'webgent/exportNotice',
  default: null
});

export const optimisticCurrentTabSharedAtom = atom<boolean | null>({
  key: 'webgent/optimisticCurrentTabShared',
  default: null
});

export const currentTabSyncingAtom = atom<boolean>({
  key: 'webgent/currentTabSyncing',
  default: false
});

export const tvWidgetStatusSelector = selector<{
  crtSize: number;
  running: boolean;
  configured: boolean;
}>({
  key: 'webgent/tvWidgetStatus',
  get: ({ get }) => {
    const snap = get(snapshotAtom);
    return {
      crtSize: snap?.settings.crtSize ?? 72,
      running: Boolean(snap?.runState.running),
      configured: snap ? snap.settings.configured : true
    };
  }
});

export const hoverExpandSelector = selector<boolean>({
  key: 'webgent/hoverExpand',
  get: ({ get }) => Boolean(get(snapshotAtom)?.settings.hoverExpand)
});

export const isRunningSelector = selector<boolean>({
  key: 'webgent/isRunning',
  get: ({ get }) => {
    const snap = get(snapshotAtom);
    return Boolean(snap?.runState.running);
  }
});

export const showStepsSelector = selector<boolean>({
  key: 'webgent/showSteps',
  get: ({ get }) => get(snapshotAtom)?.settings.showSteps ?? true
});

export const planTreeSelector = selector<PlanNode[]>({
  key: 'webgent/planTree',
  get: ({ get }) => get(snapshotAtom)?.planTree ?? []
});

export const skillsSelector = selector<ToolStrategy[]>({
  key: 'webgent/skills',
  get: ({ get }) => get(snapshotAtom)?.skills ?? []
});

export const chatMessagesSelector = selector<ChatMessage[]>({
  key: 'webgent/chatMessages',
  get: ({ get }) => {
    const serverMsgs = get(snapshotAtom)?.messages ?? [];
    const optimistics = get(optimisticMessagesAtom);
    if (optimistics.length === 0) return serverMsgs;

    let searchFrom = 0;
    const unresolved: ChatMessage[] = [];
    for (const opt of optimistics) {
      const start = Math.max(searchFrom, opt.afterServerIndex);
      let matchedIdx = -1;
      for (let i = start; i < serverMsgs.length; i += 1) {
        const candidate = serverMsgs[i]!;
        if (candidate.role === 'user' && candidate.text === opt.text) {
          matchedIdx = i;
          break;
        }
      }
      if (matchedIdx >= 0) {
        searchFrom = matchedIdx + 1;
      } else {
        unresolved.push(opt);
      }
    }

    return unresolved.length > 0 ? [...serverMsgs, ...unresolved] : serverMsgs;
  }
});

export const liveStepsSelector = selector<{
  running: boolean;
  visible: boolean;
  phase: string;
  detail: string;
  steps: ExecutedStep[];
}>({
  key: 'webgent/liveSteps',
  get: ({ get }) => {
    const snap = get(snapshotAtom);
    const steps = snap?.runState.liveSteps ?? [];
    const running = Boolean(snap?.runState.running);
    return {
      running,
      visible: running && steps.length > 0,
      phase: snap?.runState.phase ?? 'Run',
      detail: snap?.runState.detail ?? '',
      steps
    };
  }
});

export const filteredSessionsSelector = selector<{
  sessions: AgentSessionMeta[];
  totalCount: number;
  activeSessionId: string | undefined;
}>({
  key: 'webgent/filteredSessions',
  get: ({ get }) => {
    const snapshot = get(snapshotAtom);
    const sessions = snapshot?.sessions ?? [];
    const query = get(sessionSearchQueryAtom).trim().toLowerCase();
    return {
      activeSessionId: snapshot?.activeSessionId,
      totalCount: sessions.length,
      sessions: query
        ? sessions.filter(
            (s) =>
              s.title.toLowerCase().includes(query) ||
              s.sessionId.toLowerCase().includes(query)
          )
        : sessions
    };
  }
});

export const tabSharingPartitionedSelector = selector<{
  shared: SharedTabEntry[];
  muted: SharedTabEntry[];
  totalShared: number;
  totalMuted: number;
  query: string;
}>({
  key: 'webgent/tabSharingPartitioned',
  get: ({ get }) => {
    const allTabs = get(tabSharingListAtom);
    const query = get(tabSearchQueryAtom).trim().toLowerCase();
    const allShared = allTabs.filter((t) => t.shared);
    const allMuted = allTabs.filter((t) => !t.shared);

    const matches = (tab: SharedTabEntry): boolean => {
      if (!query) return true;
      return (
        tab.title.toLowerCase().includes(query) ||
        tab.url.toLowerCase().includes(query) ||
        (tab.groupTitle ?? '').toLowerCase().includes(query)
      );
    };

    return {
      shared: allShared.filter(matches),
      muted: allMuted.filter(matches),
      totalShared: allShared.length,
      totalMuted: allMuted.length,
      query
    };
  }
});

export function countPlanProgress(nodes: PlanNode[]): {
  total: number;
  current: number;
} {
  const leaves: PlanNode[] = [];
  const collect = (list: PlanNode[]) => {
    for (const n of list) {
      if (n.subtasks.length > 0) {
        collect(n.subtasks);
      } else {
        leaves.push(n);
      }
    }
  };
  collect(nodes);
  if (leaves.length === 0) return { total: 0, current: 0 };

  const activeIdx = leaves.findIndex(
    (n) => n.status === 'in_progress' || n.status === 'blocked_on_user'
  );
  if (activeIdx >= 0) {
    return { total: leaves.length, current: activeIdx + 1 };
  }
  const doneCount = leaves.filter((n) => n.status === 'completed').length;
  return {
    total: leaves.length,
    current: Math.min(leaves.length, Math.max(1, doneCount))
  };
}

export const isWaitingForReplySelector = selector<boolean>({
  key: 'webgent/isWaitingForReply',
  get: ({ get }) => {
    const snap = get(snapshotAtom);
    const hasPendingSend = get(optimisticMessagesAtom).length > 0;
    const running = Boolean(snap?.runState.running);
    const liveStepsCount = snap?.runState.liveSteps?.length ?? 0;
    // Show the 3 green loading dots ONLY while waiting before the first step begins
    return (running && liveStepsCount === 0) || hasPendingSend;
  }
});

export const headerStatusSelector = selector<{
  configured: boolean;
  activeSessionId: string | undefined;
  modelLabel: string;
  modelTitle: string;
  statusText: string;
  memText: string;
  planText: string;
  skillsText: string;
  showSteps: boolean;
  running: boolean;
  totalKnowledgeCount: number;
  currentTabShared: boolean;
  currentTabScriptable: boolean;
  currentTabSyncing: boolean;
}>({
  key: 'webgent/headerStatus',
  get: ({ get }) => {
    const snapshot = get(snapshotAtom);
    const hasPendingSend = get(optimisticMessagesAtom).length > 0;
    const exportNotice = get(exportNoticeAtom);
    const optimisticTabShared = get(optimisticCurrentTabSharedAtom);
    const currentTabSyncing = get(currentTabSyncingAtom);
    if (!snapshot) {
      return {
        configured: true,
        activeSessionId: undefined,
        modelLabel: '—',
        modelTitle: '',
        statusText: exportNotice ?? (hasPendingSend ? 'SEND...' : 'IDLE'),
        memText: 'MEM 0/0',
        planText: 'PLAN',
        skillsText: 'SKILLS',
        showSteps: true,
        running: false,
        totalKnowledgeCount: 0,
        currentTabShared: optimisticTabShared ?? false,
        currentTabScriptable: true,
        currentTabSyncing
      };
    }

    const { settings, runState, currentPageKnowledgeCount, totalKnowledgeCount } = snapshot;
    const shortModel = settings.model.includes('/')
      ? settings.model.split('/').pop() || settings.model
      : settings.model;

    const sharedTabs = snapshot.sharedTabCount ?? 0;
    const planProg = countPlanProgress(snapshot.planTree);
    const statusText = exportNotice
      ? exportNotice
      : runState.running
        ? planProg.total > 0
          ? `${runState.phase} ${planProg.current}/${planProg.total}`
          : `${runState.phase} ${runState.step}`
        : hasPendingSend
          ? 'SEND...'
          : `TABS ${sharedTabs}/${snapshot.openTabCount}`;

    const skillsCount = snapshot.skills?.length ?? 0;

    const providerLabel = getProviderDescriptor(settings.provider).label;
    const currentTabShared =
      optimisticTabShared !== null
        ? optimisticTabShared
        : Boolean(snapshot.currentTabShared);

    return {
      configured: settings.configured,
      activeSessionId: snapshot.activeSessionId,
      modelLabel: settings.configured ? shortModel : 'NO KEY',
      modelTitle: settings.configured
        ? `[${providerLabel}] ${settings.model}`
        : 'Open settings',
      statusText,
      memText: `MEM ${currentPageKnowledgeCount}/${totalKnowledgeCount}`,
      planText: snapshot.planTree.length > 0 ? `PLAN ${snapshot.planTree.length}` : 'PLAN',
      skillsText: skillsCount > 0 ? `SKILLS ${skillsCount}` : 'SKILLS',
      showSteps: settings.showSteps,
      running: runState.running,
      totalKnowledgeCount,
      currentTabShared,
      currentTabScriptable: snapshot.currentTabScriptable !== false,
      currentTabSyncing
    };
  }
});
