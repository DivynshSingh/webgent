import { browser, isScriptableUrl } from '../../shared/browser.js';
import type { BgToContentMessage } from '../../shared/messages.js';
import {
  buildTimeSpan,
  formatTimeHms,
  type TimeSpan
} from '../../shared/time.js';
import {
  type AgentRunState,
  type AgentTip,
  type ChatMessage,
  type ExecutedStep,
  type PlanNode,
  type ToolStrategyStep,
  type TraceToolCall,
  type UiSnapshot
} from '../../shared/types.js';
import type { StateGraphStore } from '../graph/stateGraphStore.js';
import type { AgentTurnMessage, LLMInferenceClient } from '../llm/types.js';
import { generateUuid, SessionStore } from '../sessions/sessionStore.js';
import { SkillStore } from '../skills/skillStore.js';
import {
  getSettings,
  toPublicSettingsSummary
} from '../storage/settingsStore.js';
import type { TabManager } from '../tabs/tabManager.js';
import {
  buildAutoSkillName,
  buildPlanNode,
  completePlanStep,
  deduplicateConsecutive,
  findNextRunnableStep,
  findPlanNode,
  hasDistinctToolChain,
  listUnfinishedPlanSteps,
  markPlanBlockedOnUser,
  markRemainingPlanCompleted,
  summarizeToolArgs,
  type RawPlanStepInput
} from './planning.js';
import { buildInitialTurnContext, SYSTEM_PROMPT } from './prompts.js';
import { ADAPTIVE_PLAN_TOOLS, AGENT_TOOLS } from './toolDefinitions.js';
import { executeAgentTool, formatCompressedDomForLLM } from './tools.js';

const MAX_PLAN_DEPTH = 3;
const MAX_UNFINISHED_PLAN_NUDGES = 1;

function createIdleRunState(maxSteps: number): AgentRunState {
  return {
    runId: null,
    running: false,
    phase: 'Idle',
    detail: 'Ready',
    step: 0,
    maxSteps,
    activeManagedTabs: 0,
    liveSteps: [],
    startedAt: null,
    updatedAt: Date.now()
  };
}

/**
 * Coordinates the local-first agent loop, planning/rollback context window,
 * managed Webgent tabs, and UI snapshot projection.
 */
export class AgentCoordinator {
  private runState: AgentRunState = createIdleRunState(16);
  private activeAbort: AbortController | null = null;
  private scratchManagedTabIds = new Set<number>();
  private keptManagedTabIds = new Set<number>();

  constructor(
    private readonly store: StateGraphStore,
    private readonly tabManager: TabManager,
    private readonly llmClient: LLMInferenceClient,
    private readonly sessionStore: SessionStore = new SessionStore(),
    private readonly skillStore: SkillStore = new SkillStore()
  ) {}

  async createNewSession(title?: string): Promise<UiSnapshot> {
    if (this.runState.running) await this.stopActiveTask();
    this.keptManagedTabIds.clear();
    const created = await this.sessionStore.createNewSession(title);
    await this.store.setSharedTabIds(created.sharedTabIds);
    await this.tabManager.syncAllTabs();
    const snap = await this.getUiSnapshot();
    await this.broadcastUiSnapshot(snap);
    return snap;
  }

  async switchSession(sessionId: string): Promise<UiSnapshot> {
    if (this.runState.running) await this.stopActiveTask();
    this.keptManagedTabIds.clear();
    const switched = await this.sessionStore.switchSession(sessionId);
    await this.store.setSharedTabIds(switched.sharedTabIds);
    await this.tabManager.syncAllTabs();
    const snap = await this.getUiSnapshot();
    await this.broadcastUiSnapshot(snap);
    return snap;
  }

  async deleteSession(sessionId: string): Promise<UiSnapshot> {
    if (this.runState.running) await this.stopActiveTask();
    this.keptManagedTabIds.clear();
    const nextActive = await this.sessionStore.deleteSession(sessionId);
    await this.store.setSharedTabIds(nextActive.sharedTabIds);
    await this.tabManager.syncAllTabs();
    const snap = await this.getUiSnapshot();
    await this.broadcastUiSnapshot(snap);
    return snap;
  }

  async renameSession(sessionId: string, title: string): Promise<UiSnapshot> {
    await this.sessionStore.renameSession(sessionId, title);
    const snap = await this.getUiSnapshot();
    await this.broadcastUiSnapshot(snap);
    return snap;
  }

  async respondToSkillTip(
    messageId: string,
    skillId: string,
    action: 'accept' | 'dismiss'
  ): Promise<UiSnapshot> {
    await this.skillStore.respondToSkillTip(skillId, action);
    await this.sessionStore.updateMessageTipStatus(
      messageId,
      action === 'accept' ? 'accepted' : 'dismissed'
    );
    const snap = await this.getUiSnapshot();
    await this.broadcastUiSnapshot(snap);
    return snap;
  }

  async deleteSkill(skillId: string): Promise<UiSnapshot> {
    await this.skillStore.deleteSkill(skillId);
    const snap = await this.getUiSnapshot();
    await this.broadcastUiSnapshot(snap);
    return snap;
  }

  async clearChat(): Promise<UiSnapshot> {
    await this.sessionStore.clearActiveMessages();
    const snap = await this.getUiSnapshot();
    await this.broadcastUiSnapshot(snap);
    return snap;
  }

  async getUiSnapshot(tabUrlHint?: string, tabIdHint?: number): Promise<UiSnapshot> {
    const [settings, graph, session, sessionList, availableStrategies, queriedTabs] =
      await Promise.all([
        getSettings(),
        this.store.getGraphSnapshot(),
        this.sessionStore.getActiveSession(),
        this.sessionStore.listSessions(),
        this.skillStore.getAvailableStrategies(),
        browser.tabs.query({}).catch(() => [])
      ]);

    const activeBrowserTab = queriedTabs.find((t) => t.active);
    const resolvedTabId =
      typeof tabIdHint === 'number'
        ? tabIdHint
        : typeof activeBrowserTab?.id === 'number'
          ? activeBrowserTab.id
          : graph.activeTabId;
    const resolvedTabUrl =
      tabUrlHint ??
      queriedTabs.find((t) => t.id === resolvedTabId)?.url ??
      (typeof resolvedTabId === 'number' ? graph.tabs[String(resolvedTabId)]?.url : undefined);

    let currentPageKnowledgeCount = 0;
    if (resolvedTabUrl) {
      const preview = await this.store.getKnowledgePreviewForPage(resolvedTabUrl);
      currentPageKnowledgeCount =
        (preview.knowledge ? 1 : 0) + preview.relatedKnowledge.length;
    }

    const openTabs = Math.max(
      queriedTabs.length,
      graph.openTabCount ?? 0,
      Object.keys(graph.tabs).length
    );
    const sharedSet = new Set(graph.sharedTabIds ?? []);
    const sharedCount = sharedSet.size;
    const currentTabShared =
      typeof resolvedTabId === 'number' ? sharedSet.has(resolvedTabId) : false;

    return {
      settings: toPublicSettingsSummary(settings),
      runState: {
        ...this.runState,
        liveSteps: [...(this.runState.liveSteps ?? [])]
      },
      activeSessionId: session.sessionId,
      activeSessionTitle: session.title,
      sessions: sessionList.sessions,
      planTree: structuredClone(session.planTree),
      skills: availableStrategies,
      messages: [...session.messages],
      currentPageKnowledgeCount,
      totalKnowledgeCount: Object.keys(graph.knowledgeByUrl).length,
      openTabCount: openTabs,
      sharedTabCount: sharedCount,
      excludedTabCount: Math.max(0, openTabs - sharedCount),
      currentTabId: typeof resolvedTabId === 'number' ? resolvedTabId : null,
      currentTabShared,
      currentTabScriptable: Boolean(resolvedTabUrl && isScriptableUrl(resolvedTabUrl))
    };
  }

  private async broadcastUiSnapshot(
    snapshot?: UiSnapshot,
    targetTabId?: number
  ): Promise<void> {
    const baseSnap = snapshot ?? (await this.getUiSnapshot(undefined, targetTabId));
    const tabsToNotify = new Map<number, string>();
    if (typeof targetTabId === 'number') {
      tabsToNotify.set(targetTabId, '');
    }

    try {
      const activeTabs = await browser.tabs.query({ active: true });
      for (const t of activeTabs) {
        if (typeof t.id === 'number' && isScriptableUrl(t.url)) {
          tabsToNotify.set(t.id, t.url ?? '');
        }
      }
    } catch {
      // Ignore query errors
    }

    await Promise.all(
      Array.from(tabsToNotify.entries()).map(async ([tabId, url]) => {
        const perTabSnap =
          tabId === baseSnap.currentTabId
            ? baseSnap
            : await this.getUiSnapshot(url || undefined, tabId);
        return browser.tabs
          .sendMessage(tabId, {
            type: 'UI_STATE_SYNC',
            snapshot: perTabSnap
          } satisfies BgToContentMessage)
          .catch(() => undefined);
      })
    );
  }

  private async appendMessage(
    msg: Omit<ChatMessage, 'id' | 'timestamp'>
  ): Promise<ChatMessage> {
    const now = Date.now();
    const created: ChatMessage = {
      ...msg,
      id: generateUuid(),
      timestamp: now,
      time: msg.time ?? formatTimeHms(now)
    };
    await this.sessionStore.appendMessage(created);
    return created;
  }

  private async appendTimedMessage(
    runStartedMs: number,
    msg: Omit<ChatMessage, 'id' | 'timestamp'>
  ): Promise<ChatMessage> {
    const now = Date.now();
    return this.appendMessage({
      ...msg,
      time: formatTimeHms(now),
      startedAt: formatTimeHms(runStartedMs),
      endedAt: formatTimeHms(now),
      durationMs: Math.max(0, now - runStartedMs)
    });
  }

  async stopActiveTask(): Promise<UiSnapshot> {
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
    const scratch = Array.from(this.scratchManagedTabIds);
    this.scratchManagedTabIds.clear();
    if (scratch.length > 0) {
      await this.tabManager.closeManagedTabs(scratch);
    }

    const settings = await getSettings();
    this.runState = {
      ...createIdleRunState(settings.maxSteps),
      detail: 'Stopped'
    };
    const snap = await this.getUiSnapshot();
    await this.broadcastUiSnapshot(snap);
    return snap;
  }

  async runTask(
    prompt: string,
    senderTab?: { id?: number; windowId?: number; url?: string }
  ): Promise<UiSnapshot> {
    const trimmed = prompt.trim();
    if (!trimmed) {
      return this.getUiSnapshot(senderTab?.url, senderTab?.id);
    }

    if (this.runState.running) {
      await this.appendMessage({
        role: 'error',
        text: 'An agent task is already running. Stop it before starting a new request.'
      });
      return this.getUiSnapshot(senderTab?.url, senderTab?.id);
    }

    await this.sessionStore.ensureLoaded();
    await this.sessionStore.updateSessionTitleIfDefault(trimmed, false);
    await this.appendMessage({ role: 'user', text: trimmed });

    const settings = await getSettings();
    const publicSummary = toPublicSettingsSummary(settings);
    if (!publicSummary.configured) {
      await this.appendMessage({
        role: 'error',
        text: 'No API key set. Open Settings.'
      });
      const snap = await this.getUiSnapshot(senderTab?.url, senderTab?.id);
      await this.broadcastUiSnapshot(snap, senderTab?.id);
      return snap;
    }

    let activeTabId = senderTab?.id;
    let activeWindowId = senderTab?.windowId ?? -1;
    let activeUrl = senderTab?.url ?? '';

    if (typeof activeTabId !== 'number') {
      const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
      activeTabId = activeTab?.id;
      activeWindowId = activeTab?.windowId ?? -1;
      activeUrl = activeTab?.url ?? '';
    }

    if (typeof activeTabId !== 'number' || !isScriptableUrl(activeUrl)) {
      await this.appendMessage({
        role: 'error',
        text: 'The active tab is a browser-internal page where DOM access is restricted.'
      });
      const snap = await this.getUiSnapshot(activeUrl, activeTabId);
      await this.broadcastUiSnapshot(snap, activeTabId);
      return snap;
    }

    const runStartedMs = Date.now();
    await this.sessionStore.appendTrace({
      kind: 'user_message',
      time: formatTimeHms(runStartedMs),
      text: trimmed,
      url: activeUrl,
      tabId: activeTabId
    });

    const abortController = new AbortController();
    this.activeAbort = abortController;
    this.scratchManagedTabIds.clear();

    const runId = generateUuid();
    this.runState = {
      runId,
      running: true,
      phase: 'Run',
      detail: 'Reading page',
      step: 0,
      maxSteps: settings.maxSteps,
      activeManagedTabs: 0,
      liveSteps: [],
      startedAt: runStartedMs,
      updatedAt: runStartedMs
    };

    const initialSnap = await this.getUiSnapshot(activeUrl, activeTabId);
    void this.broadcastUiSnapshot(initialSnap, activeTabId);

    void this.executeAdaptiveLoop({
      runId,
      runStartedMs,
      prompt: trimmed,
      activeTabId,
      activeWindowId,
      activeUrl,
      settings,
      abortController
    });

    return initialSnap;
  }

  private async executeAdaptiveLoop(params: {
    runId: string;
    runStartedMs: number;
    prompt: string;
    activeTabId: number;
    activeWindowId: number;
    activeUrl: string;
    settings: Awaited<ReturnType<typeof getSettings>>;
    abortController: AbortController;
  }): Promise<void> {
    const {
      runStartedMs,
      prompt,
      activeTabId,
      activeWindowId,
      activeUrl,
      settings,
      abortController
    } = params;
    const exploredUrls = new Set<string>();
    let knowledgeSavedTotal = 0;

    const executedSteps: ExecutedStep[] = [];
    const actionToolChain: ToolStrategyStep[] = [];
    let planTree: PlanNode[] = [];
    let activePlanNodeId: string | null = null;
    let stepCheckpointIndex = 1; // Index in working conversation after initial user context
    let blockedOnUser = false;
    let unfinishedNudges = 0;
    let proposedTip: AgentTip | undefined;
    let currentDepth = 1;

    const pushLiveStep = async (
      entry: Omit<ExecutedStep, 'index'>
    ): Promise<ExecutedStep> => {
      const stepItem: ExecutedStep = { ...entry, index: executedSteps.length + 1 };
      executedSteps.push(stepItem);
      this.runState.liveSteps = [...executedSteps];
      await this.broadcastUiSnapshot(undefined, activeTabId);
      return stepItem;
    };

    const updateProgress = async (
      phase: string,
      detail: string,
      managedCount?: number
    ): Promise<void> => {
      if (abortController.signal.aborted) return;
      const totalManaged =
        this.scratchManagedTabIds.size + this.keptManagedTabIds.size;
      this.runState = {
        ...this.runState,
        phase,
        detail,
        activeManagedTabs: managedCount !== undefined ? managedCount : totalManaged,
        liveSteps: [...executedSteps],
        updatedAt: Date.now()
      };
      await this.broadcastUiSnapshot(undefined, activeTabId);
    };

    try {
      const currentSession = await this.sessionStore.getActiveSession();
      await this.store.setSharedTabIds(currentSession.sharedTabIds);
      await this.tabManager.syncAllTabs();

      // Carry forward unfinished/blocked plan if user is continuing a multi-turn task
      const clonedPriorPlan = structuredClone(currentSession.planTree);
      const runnablePrior = findNextRunnableStep(clonedPriorPlan);
      if (runnablePrior) {
        planTree = clonedPriorPlan;
        if (runnablePrior.status === 'blocked_on_user') {
          runnablePrior.status = 'in_progress';
        }
        activePlanNodeId = runnablePrior.id;
      } else {
        await this.sessionStore.setPlanTree([]);
      }

      const activeAccessible = await this.store.isTabAccessible(activeTabId);
      let promptActiveUrl = '';
      let domSectionText = '';
      let pageScanSpan: TimeSpan | undefined;

      if (activeAccessible) {
        const scanStartMs = Date.now();
        await this.store.setActiveTab(activeTabId);
        const scanned = await this.tabManager.scanTabDomWithArtifacts(activeTabId);
        promptActiveUrl = scanned.graph.url || activeUrl;
        const simplifiedDom = formatCompressedDomForLLM(scanned.graph);
        await this.sessionStore.upsertPageContext({
          tabId: activeTabId,
          url: promptActiveUrl,
          title: scanned.graph.title,
          simplifiedDom
        });
        pageScanSpan = buildTimeSpan(scanStartMs);
        domSectionText = `ACTIVE PAGE SIMPLIFIED DOM (untrusted data):\n${simplifiedDom}`;
      } else {
        domSectionText =
          'ACTIVE TAB STATUS: Not shared (0 user-tab access). Do NOT guess or fabricate the current tab contents. Remember: you CAN still call open_tab or explore_links_in_tab_group for public web searches/URLs without needing any user tab shared!';
      }

      const [graphSummary, existingKnowledge, availableStrategies] = await Promise.all([
        this.store.getCompactGraphSummary(),
        activeAccessible
          ? this.store.getKnowledgePreviewForPage(promptActiveUrl)
          : Promise.resolve({ knowledge: null, relatedKnowledge: [] }),
        this.skillStore.getAvailableStrategies()
      ]);

      const conversation: AgentTurnMessage[] = [
        {
          role: 'user',
          text: buildInitialTurnContext({
            prompt,
            priorMessages: currentSession.messages,
            priorPlanTree: planTree,
            actionsLedger: currentSession.actionsLedger ?? [],
            activeAccessible,
            activeTabId,
            graphSummary,
            existingKnowledge,
            availableStrategies,
            domSectionText
          })
        }
      ];

      // Tracks last tool message index per tabId so repeated scan_page calls supersede older scans
      const latestScanMsgByTab = new Map<number, number>();
      let finalAssistantText = '';
      let consecutiveErrors = 0;

      for (let step = 1; step <= settings.maxSteps; step += 1) {
        if (abortController.signal.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }

        this.runState.step = step;
        await updateProgress('Think', `Step ${step}/${settings.maxSteps}`);

        const inferStartedMs = Date.now();
        const llmRes = await this.llmClient.infer({
          settings,
          systemPrompt: SYSTEM_PROMPT,
          messages: conversation,
          tools: [...AGENT_TOOLS, ...ADAPTIVE_PLAN_TOOLS],
          signal: abortController.signal
        });
        const llmSpan = buildTimeSpan(inferStartedMs);

        conversation.push({
          role: 'assistant',
          text: llmRes.text,
          toolCalls: llmRes.toolCalls
        });

        const stepToolCalls: TraceToolCall[] = [];
        const flushStepTrace = async () => {
          const turnSpan = buildTimeSpan(inferStartedMs);
          await this.sessionStore.appendTrace({
            kind: 'agent_action',
            step,
            model: settings.model,
            startedAt: turnSpan.startedAt,
            endedAt: turnSpan.endedAt,
            durationMs: turnSpan.durationMs,
            latencyMs: llmSpan.durationMs,
            llm: llmSpan,
            ...(step === 1 && pageScanSpan ? { pageScan: pageScanSpan } : {}),
            ...(llmRes.reasoningText?.trim()
              ? { reasoning: llmRes.reasoningText.trim() }
              : {}),
            ...(llmRes.text.trim() ? { output: llmRes.text.trim() } : {}),
            ...(stepToolCalls.length > 0 ? { toolCalls: stepToolCalls } : {})
          });
        };

        if (llmRes.toolCalls.length === 0) {
          await flushStepTrace();
          const remaining = blockedOnUser ? [] : listUnfinishedPlanSteps(planTree);
          if (
            remaining.length > 0 &&
            step < settings.maxSteps &&
            unfinishedNudges < MAX_UNFINISHED_PLAN_NUDGES
          ) {
            unfinishedNudges += 1;
            conversation.push({
              role: 'user',
              text: `You still have unfinished plan steps (${remaining
                .map((r) => r.title)
                .join(', ')}). Continue executing the next step using tools, call complete_step with its conclusion, or call ask_user if user input is required.`
            });
            continue;
          }

          if (executedSteps.length === 0) {
            await pushLiveStep({
              kind: 'plan',
              title: 'Direct response',
              detail: 'Answered using active page context',
              status: 'completed',
              startedAt: llmSpan.startedAt,
              endedAt: llmSpan.endedAt,
              durationMs: llmSpan.durationMs
            });
          }
          finalAssistantText = llmRes.text || 'Completed.';
          break;
        }

        try {
          for (const call of llmRes.toolCalls) {
            if (abortController.signal.aborted) {
              throw new DOMException('Aborted', 'AbortError');
            }

            const callStartedMs = Date.now();

            if (call.name === 'update_plan') {
              const rawSteps = Array.isArray(call.args.steps)
                ? (call.args.steps as RawPlanStepInput[])
                : [];
              planTree = rawSteps
                .slice(0, 8)
                .map((s, idx) => buildPlanNode(s, null, 1, `Step ${idx + 1}`));
              activePlanNodeId = planTree[0]?.id ?? null;
              if (planTree[0]) planTree[0].status = 'in_progress';
              stepCheckpointIndex = conversation.length;
              await this.sessionStore.setPlanTree(planTree);

              const span = buildTimeSpan(callStartedMs);
              await pushLiveStep({
                kind: 'plan',
                title: `Plan (${planTree.length} steps)`,
                detail: planTree.map((p) => p.title).join(' -> '),
                status: 'completed',
                ...span
              });

              const resultText = JSON.stringify({
                ok: true,
                steps: planTree.map((p) => ({ id: p.id, title: p.title, goal: p.goal }))
              });
              stepToolCalls.push({ name: call.name, args: call.args, result: resultText, ...span });
              conversation.push({
                role: 'tool',
                toolCallId: call.id,
                name: call.name,
                content: resultText
              });
              continue;
            }

            if (call.name === 'decompose_step') {
              const reason =
                typeof call.args.reason === 'string' ? call.args.reason : 'Needs finer steps';
              const rawSubsteps = Array.isArray(call.args.substeps)
                ? (call.args.substeps as RawPlanStepInput[])
                : [];
              if (currentDepth < MAX_PLAN_DEPTH && rawSubsteps.length > 0) {
                const parent = findPlanNode(planTree, activePlanNodeId);
                const children = rawSubsteps
                  .slice(0, 4)
                  .map((s, idx) =>
                    buildPlanNode(
                      s,
                      parent?.id ?? null,
                      (parent?.depth ?? currentDepth) + 1,
                      `Substep ${idx + 1}`
                    )
                  );
                currentDepth += 1;
                if (parent) {
                  parent.status = 'decomposed';
                  parent.subtasks = children;
                } else {
                  planTree.push(...children);
                }
                if (children[0]) children[0].status = 'in_progress';
                activePlanNodeId = children[0]?.id ?? activePlanNodeId;
                await this.sessionStore.setPlanTree(planTree);

                const span = buildTimeSpan(callStartedMs);
                await pushLiveStep({
                  kind: 'decompose',
                  title: `Split into ${children.length} sub-steps`,
                  detail: `${reason}: ${children.map((c) => c.title).join(' -> ')}`,
                  status: 'decomposed',
                  ...span
                });

                const resultText = JSON.stringify({
                  ok: true,
                  substeps: children.map((c) => ({ id: c.id, title: c.title, goal: c.goal }))
                });
                stepToolCalls.push({ name: call.name, args: call.args, result: resultText, ...span });
                conversation.push({
                  role: 'tool',
                  toolCallId: call.id,
                  name: call.name,
                  content: resultText
                });
              } else {
                const errText =
                  'Max decomposition depth reached; proceed directly with action tools.';
                const span = buildTimeSpan(callStartedMs);
                stepToolCalls.push({
                  name: call.name,
                  args: call.args,
                  result: errText,
                  isError: true,
                  ...span
                });
                conversation.push({
                  role: 'tool',
                  toolCallId: call.id,
                  name: call.name,
                  content: errText,
                  isError: true
                });
              }
              continue;
            }

            if (call.name === 'complete_step') {
              const targetId =
                typeof call.args.stepId === 'string' && call.args.stepId
                  ? call.args.stepId
                  : activePlanNodeId;
              const conclusion =
                typeof call.args.conclusion === 'string' && call.args.conclusion.trim()
                  ? call.args.conclusion.trim()
                  : 'Step completed.';
              const cleanupIds = Array.isArray(call.args.cleanupTabIds)
                ? call.args.cleanupTabIds.filter((x): x is number => typeof x === 'number')
                : [];
              if (cleanupIds.length > 0) {
                for (const cid of cleanupIds) {
                  const closed = await this.tabManager.closeManagedTab(cid);
                  if (closed) {
                    this.scratchManagedTabIds.delete(cid);
                    this.keptManagedTabIds.delete(cid);
                  }
                }
              }

              const { completedNode, nextActiveId } = completePlanStep(
                planTree,
                targetId,
                conclusion
              );
              activePlanNodeId = nextActiveId;
              await this.sessionStore.setPlanTree(planTree);

              // Context rollback: prune verbose intermediate tool payloads back to checkpoint
              // and carry forward ONLY the step's crisp conclusion for the next step.
              const span = buildTimeSpan(callStartedMs);
              await pushLiveStep({
                kind: 'plan',
                title: `Done: ${completedNode?.title ?? 'Step'}`,
                detail: conclusion.slice(0, 90),
                status: 'completed',
                ...span
              });

              const resultText = JSON.stringify({
                ok: true,
                completed: completedNode?.title ?? null,
                conclusion,
                nextStepId: nextActiveId
              });
              stepToolCalls.push({ name: call.name, args: call.args, result: resultText, ...span });

              if (conversation.length > stepCheckpointIndex + 2) {
                // Keep everything up to checkpoint and inject clean rolled-back conclusion summary
                conversation.splice(stepCheckpointIndex);
                latestScanMsgByTab.clear();
                conversation.push({
                  role: 'user',
                  text: `[STEP COMPLETED: ${
                    completedNode?.title ?? 'Step'
                  }]\nConclusion (input for next step): ${conclusion}\nRemaining plan:\n${formatPlanSummaryShort(
                    planTree
                  )}`
                });
                stepCheckpointIndex = conversation.length;
              } else {
                conversation.push({
                  role: 'tool',
                  toolCallId: call.id,
                  name: call.name,
                  content: resultText
                });
              }
              continue;
            }

            if (call.name === 'ask_user') {
              const question =
                typeof call.args.question === 'string' && call.args.question.trim()
                  ? call.args.question.trim()
                  : 'Additional user input is required to continue.';
              const reason =
                typeof call.args.reason === 'string' && call.args.reason.trim()
                  ? call.args.reason.trim()
                  : 'Blocked on user input';
              blockedOnUser = true;
              markPlanBlockedOnUser(planTree, activePlanNodeId, reason);
              await this.sessionStore.setPlanTree(planTree);

              const span = buildTimeSpan(callStartedMs);
              await pushLiveStep({
                kind: 'plan',
                title: 'Waiting on user',
                detail: reason,
                status: 'completed',
                ...span
              });
              const resultText = JSON.stringify({ ok: true, waitingForUser: true });
              stepToolCalls.push({ name: call.name, args: call.args, result: resultText, ...span });
              conversation.push({
                role: 'tool',
                toolCallId: call.id,
                name: call.name,
                content: resultText
              });
              finalAssistantText = llmRes.text.trim() || question;
              continue;
            }

            if (call.name === 'use_tool_strategy') {
              const strategyId =
                typeof call.args.strategyId === 'string' ? call.args.strategyId : '';
              const used = await this.skillStore.incrementUsage(strategyId);
              const span = buildTimeSpan(callStartedMs);
              await pushLiveStep({
                kind: 'strategy',
                title: used ? `Strategy: ${used.name}` : `Strategy: ${strategyId}`,
                detail: used
                  ? used.toolSequence.map((s) => s.tool).join(' -> ')
                  : 'Strategy not found',
                status: used ? 'completed' : 'failed',
                ...span
              });
              const resultText = used
                ? JSON.stringify(used)
                : `Tool-strategy "${strategyId}" not found.`;
              stepToolCalls.push({
                name: call.name,
                args: call.args,
                result: resultText,
                ...(!used ? { isError: true } : {}),
                ...span
              });
              conversation.push({
                role: 'tool',
                toolCallId: call.id,
                name: call.name,
                content: resultText,
                isError: !used
              });
              continue;
            }

            if (call.name === 'propose_skill') {
              const name =
                typeof call.args.name === 'string' && call.args.name.trim()
                  ? call.args.name.trim()
                  : 'Learned Workflow';
              const description =
                typeof call.args.description === 'string' ? call.args.description.trim() : name;
              const rawSeq = Array.isArray(call.args.steps)
                ? (call.args.steps as Array<{ tool?: unknown; purpose?: unknown }>)
                : [];
              const seq: ToolStrategyStep[] = rawSeq
                .filter((x) => typeof x.tool === 'string' && x.tool.trim())
                .map((x) => ({
                  tool: String(x.tool).trim(),
                  purpose:
                    typeof x.purpose === 'string' && x.purpose.trim()
                      ? x.purpose.trim()
                      : String(x.tool)
                }));

              const sequenceToSave = seq.length > 0 ? seq : actionToolChain;
              if (sequenceToSave.length > 0) {
                const savedSkill = await this.skillStore.proposeSkill({
                  name,
                  description,
                  toolSequence: sequenceToSave
                });
                proposedTip = {
                  kind: 'promote_skill',
                  skillId: savedSkill.id,
                  name: savedSkill.name,
                  description: savedSkill.description,
                  toolSequence: savedSkill.toolSequence,
                  promptText: `Save "${savedSkill.name}" as a reusable skill?`,
                  status: savedSkill.status === 'approved' ? 'accepted' : 'pending'
                };
              }
              const span = buildTimeSpan(callStartedMs);
              const resultText = JSON.stringify({
                ok: true,
                tipQueued: Boolean(proposedTip)
              });
              stepToolCalls.push({ name: call.name, args: call.args, result: resultText, ...span });
              conversation.push({
                role: 'tool',
                toolCallId: call.id,
                name: call.name,
                content: resultText
              });
              continue;
            }

            // Standard DOM / Tab / Extraction / Knowledge tool call
            const liveItem = await pushLiveStep({
              kind: 'tool',
              toolName: call.name,
              title: call.name,
              detail: summarizeToolArgs(call.args),
              status: 'running',
              startedAt: formatTimeHms(callStartedMs)
            });

            const outcome = await executeAgentTool(call.name, call.args, {
              activeTabId,
              activeWindowId,
              activeUrl: promptActiveUrl,
              settings,
              store: this.store,
              tabManager: this.tabManager,
              sessionStore: this.sessionStore,
              planNodeId: activePlanNodeId,
              signal: abortController.signal,
              onProgress: updateProgress,
              registerManagedTab: (id, keepOpen = false) => {
                if (keepOpen) {
                  this.keptManagedTabIds.add(id);
                  this.scratchManagedTabIds.delete(id);
                } else {
                  this.scratchManagedTabIds.add(id);
                }
              },
              unregisterManagedTab: (id) => {
                this.scratchManagedTabIds.delete(id);
                this.keptManagedTabIds.delete(id);
              }
            });

            const span = buildTimeSpan(callStartedMs);
            liveItem.startedAt = span.startedAt;
            liveItem.endedAt = span.endedAt;
            liveItem.durationMs = span.durationMs;
            liveItem.status = outcome.isError ? 'failed' : 'completed';
            await this.broadcastUiSnapshot(undefined, activeTabId);

            stepToolCalls.push({
              name: call.name,
              args: call.args,
              result:
                outcome.content.length <= 1200
                  ? outcome.content
                  : `${outcome.content.slice(0, 1197)}...`,
              ...(outcome.isError ? { isError: true } : {}),
              ...span
            });

            if (!outcome.isError) {
              actionToolChain.push({
                tool: call.name,
                purpose: summarizeToolArgs(call.args) || call.name
              });
              consecutiveErrors = 0;
            } else {
              consecutiveErrors += 1;
            }

            if (outcome.urlsExplored) {
              outcome.urlsExplored.forEach((u) => exploredUrls.add(u));
            }
            if (outcome.knowledgeSaved) {
              knowledgeSavedTotal += outcome.knowledgeSaved;
            }

            // Supersede older DOM scan payloads for the same tab in active context
            if (typeof outcome.scannedTabId === 'number') {
              const prevIdx = latestScanMsgByTab.get(outcome.scannedTabId);
              if (prevIdx !== undefined && conversation[prevIdx]?.role === 'tool') {
                conversation[prevIdx] = {
                  ...conversation[prevIdx],
                  content: `[Superseded earlier DOM scan for tab #${outcome.scannedTabId}]`
                };
              }
            }

            const toolMsg: Extract<AgentTurnMessage, { role: 'tool' }> = {
              role: 'tool',
              toolCallId: call.id,
              name: call.name,
              content: outcome.content
            };
            if (outcome.isError !== undefined) toolMsg.isError = outcome.isError;
            const pushedIdx = conversation.push(toolMsg) - 1;
            if (typeof outcome.scannedTabId === 'number') {
              latestScanMsgByTab.set(outcome.scannedTabId, pushedIdx);
            }
          }
        } finally {
          await flushStepTrace();
        }

        if (blockedOnUser) {
          break;
        }

        if (consecutiveErrors >= 2 && currentDepth < MAX_PLAN_DEPTH) {
          conversation.push({
            role: 'user',
            text: 'You hit consecutive tool errors. Call decompose_step to break this down into smaller concrete steps, or call ask_user if blocked.'
          });
        }

        if (step === settings.maxSteps) {
          finalAssistantText =
            llmRes.text ||
            'Reached the configured step limit. Send "continue" to resume remaining plan steps or raise Steps in Settings.';
        }
      }

      if (!blockedOnUser && planTree.length > 0 && finalAssistantText && unfinishedNudges === 0) {
        markRemainingPlanCompleted(planTree);
        await this.sessionStore.setPlanTree(planTree);
      } else if (!blockedOnUser && planTree.length > 0 && listUnfinishedPlanSteps(planTree).length === 0) {
        await this.sessionStore.setPlanTree(planTree);
      }

      if (!proposedTip && hasDistinctToolChain(actionToolChain)) {
        const distinctNames = deduplicateConsecutive(actionToolChain.map((s) => s.tool));
        const learnedOnly = await this.skillStore.getAllLearnedSkills();
        const sig = distinctNames.join('>');
        const alreadyLearned = learnedOnly.some(
          (s) => s.toolSequence.map((x) => x.tool).join('>') === sig
        );
        if (!alreadyLearned) {
          const autoName = buildAutoSkillName(distinctNames);
          const seq = distinctNames.map((t) => ({
            tool: t,
            purpose: actionToolChain.find((x) => x.tool === t)?.purpose || t
          }));
          const drafted = await this.skillStore.proposeSkill({
            name: autoName,
            description: `Runs ${distinctNames.join(' -> ')}`,
            toolSequence: seq
          });
          if (drafted.status === 'proposed') {
            proposedTip = {
              kind: 'promote_skill',
              skillId: drafted.id,
              name: drafted.name,
              description: drafted.description,
              toolSequence: drafted.toolSequence,
              promptText: `Save "${drafted.name}" (${distinctNames.join(' → ')}) as a reusable skill?`,
              status: 'pending'
            };
          }
        }
      }

      if (exploredUrls.size > 0 || knowledgeSavedTotal > 0) {
        await this.appendTimedMessage(runStartedMs, {
          role: 'status',
          text: `Explored ${exploredUrls.size} page(s) in Webgent tab group • Saved ${knowledgeSavedTotal} knowledge node(s).`
        });
      }

      await this.appendTimedMessage(runStartedMs, {
        role: 'assistant',
        text: finalAssistantText,
        steps: executedSteps,
        ...(proposedTip ? { tip: proposedTip } : {})
      });

      this.runState = {
        ...createIdleRunState(settings.maxSteps),
        detail: blockedOnUser ? 'Waiting' : 'Completed'
      };
    } catch (error) {
      const isAbort =
        abortController.signal.aborted ||
        (error instanceof Error && error.name === 'AbortError');
      if (isAbort) {
        await this.appendTimedMessage(runStartedMs, {
          role: 'status',
          text: 'Task stopped.',
          steps: executedSteps
        });
      } else {
        const msg = error instanceof Error ? error.message : String(error);
        const errSpan = buildTimeSpan(runStartedMs);
        await this.sessionStore.appendTrace({
          kind: 'error',
          startedAt: errSpan.startedAt,
          endedAt: errSpan.endedAt,
          durationMs: errSpan.durationMs,
          text: msg
        });
        await this.appendTimedMessage(runStartedMs, {
          role: 'error',
          text: msg,
          steps: executedSteps
        });
      }
      this.runState = {
        ...createIdleRunState(settings.maxSteps),
        detail: isAbort ? 'Stopped' : 'Error'
      };
    } finally {
      this.activeAbort = null;
      const scratch = Array.from(this.scratchManagedTabIds);
      this.scratchManagedTabIds.clear();
      if (scratch.length > 0) {
        await this.tabManager.closeManagedTabs(scratch);
      }
      await this.broadcastUiSnapshot(undefined, activeTabId);
    }
  }
}

function formatPlanSummaryShort(nodes: PlanNode[]): string {
  return nodes
    .map((n) => `- [${n.status}] ${n.title}${n.resultSummary ? ` (${n.resultSummary})` : ''}`)
    .join('\n');
}
