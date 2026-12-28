import type { ReactNode, RefObject } from 'react';
import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { useRecoilState, useRecoilValue } from 'recoil';
import remarkGfm from 'remark-gfm';
import type { ChatMessage, PlanNode } from '../../shared/types.js';
import { agentApi, useWebgentActions } from './actions.js';
import {
  activeDrawerAtom,
  activeEmptyCueAtom,
  chatMessagesSelector,
  collapsedStepMsgIdsAtom,
  expandedStepMsgIdsAtom,
  headerStatusSelector,
  isRunningSelector,
  isWaitingForReplySelector,
  knowledgePreviewAtom,
  liveStepsSelector,
  mainViewAtom,
  planTreeSelector,
  promptDraftAtom,
  showStepsSelector,
  skillsSelector
} from './state.js';
import { stopHostKeyPropagation } from './styles.js';

function renderPlanTree(nodes: PlanNode[], depth: number): ReactNode[] {
  const rows: ReactNode[] = [];
  for (const n of nodes) {
    const marker =
      n.status === 'completed'
        ? '[✓]'
        : n.status === 'in_progress'
          ? '[▶]'
          : n.status === 'decomposed'
            ? '[↳]'
            : n.status === 'blocked_on_user'
              ? '[⏸]'
              : n.status === 'failed'
                ? '[✕]'
                : '[ ]';

    const statusCls =
      n.status === 'completed' ? ' done' : n.status === 'in_progress' ? ' active' : '';

    rows.push(
      <Fragment key={n.id}>
        <div
          className={`wg-plan-row${statusCls}`}
          style={{ paddingLeft: `${depth * 12}px` }}
          title={n.resultSummary || undefined}
        >
          {marker} {n.title}
        </div>
        {n.subtasks.length > 0 ? renderPlanTree(n.subtasks, depth + 1) : null}
      </Fragment>
    );
  }
  return rows;
}

interface MessageItemProps {
  msg: ChatMessage;
  defaultStepsOpen: boolean;
  isExpandedOverride: boolean;
  isCollapsedOverride: boolean;
  onToggleSteps: (msgId: string) => void;
  onRespondSkillTip: (
    messageId: string,
    skillId: string,
    action: 'accept' | 'dismiss'
  ) => void;
  onRespondBudgetTip: (
    messageId: string,
    nextBudget: number,
    action: 'accept' | 'dismiss'
  ) => void;
}

const MessageItem = memo(function MessageItem({
  msg,
  defaultStepsOpen,
  isExpandedOverride,
  isCollapsedOverride,
  onToggleSteps,
  onRespondSkillTip,
  onRespondBudgetTip
}: MessageItemProps) {
  const stepsOpen = defaultStepsOpen ? !isCollapsedOverride : isExpandedOverride;

  const msgSpan =
    msg.startedAt && msg.endedAt
      ? ` [${msg.startedAt}→${msg.endedAt}${
          typeof msg.durationMs === 'number' ? ` · ${msg.durationMs}ms` : ''
        }]`
      : '';

  return (
    <div className={`wg-msg ${msg.role}`}>
      {msg.role === 'assistant' && msg.steps && msg.steps.length > 0 && (
        <div className="wg-steps-box">
          <button
            type="button"
            className="wg-steps-toggle"
            onClick={() => onToggleSteps(msg.id)}
          >
            {stepsOpen ? '▾' : '▸'} Steps ({msg.steps.length}){msgSpan}
          </button>
          <div className={`wg-steps-list${stepsOpen ? '' : ' hidden'}`}>
            {msg.steps.map((s) => {
              const mark =
                s.status === 'completed'
                  ? '✓'
                  : s.status === 'decomposed'
                    ? '↳'
                    : s.status === 'failed'
                      ? '✕'
                      : '●';
              const span =
                s.startedAt && s.endedAt ? ` [${s.startedAt}→${s.endedAt}]` : '';
              const dur = typeof s.durationMs === 'number' ? ` (${s.durationMs}ms)` : '';
              return (
                <div key={`${msg.id}-step-${s.index}`} className={`wg-step-line ${s.status}`}>
                  {s.index}. [{mark}] {s.title}
                  {s.detail ? ` — ${s.detail}` : ''}
                  {span}
                  {dur}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {msg.role === 'assistant' ? (
        <div className="wg-md">
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={{
              a: ({ href, children }) => (
                <a href={href} target="_blank" rel="noopener noreferrer">
                  {children}
                </a>
              )
            }}
          >
            {msg.text}
          </ReactMarkdown>
        </div>
      ) : (
        <div>{msg.text}</div>
      )}

      {msg.role === 'assistant' && msg.tip && msg.tip.status !== 'dismissed' && (
        <div className="wg-agent-tip">
          {msg.tip.kind === 'promote_skill' ? (
            <>
              <div className="wg-tip-head">Agent Tip // Skill</div>
              <div>
                {msg.tip.status === 'accepted'
                  ? `Saved skill: ${msg.tip.name}`
                  : msg.tip.promptText}
              </div>
              <div className="wg-tip-chain">
                {msg.tip.toolSequence.map((t) => t.tool).join(' → ')}
              </div>
              {msg.tip.status === 'pending' && (
                <div className="wg-tip-actions">
                  <button
                    type="button"
                    className="wg-mini-btn"
                    onClick={() =>
                      onRespondSkillTip(msg.id, msg.tip!.kind === 'promote_skill' ? msg.tip!.skillId : '', 'accept')
                    }
                  >
                    Save Skill
                  </button>
                  <button
                    type="button"
                    className="wg-mini-btn"
                    onClick={() =>
                      onRespondSkillTip(msg.id, msg.tip!.kind === 'promote_skill' ? msg.tip!.skillId : '', 'dismiss')
                    }
                  >
                    Dismiss
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="wg-tip-head">Agent Tip // Budget</div>
              <div>
                {msg.tip.status === 'accepted'
                  ? `Continuing with ${msg.tip.nextBudget} steps.`
                  : msg.tip.promptText}
              </div>
              {msg.tip.status === 'pending' && (
                <div className="wg-tip-actions" style={{ marginTop: '6px' }}>
                  <button
                    type="button"
                    className="wg-mini-btn"
                    onClick={() =>
                      onRespondBudgetTip(
                        msg.id,
                        msg.tip!.kind === 'increase_budget' ? msg.tip!.nextBudget : 24,
                        'accept'
                      )
                    }
                  >
                    {`Continue (${msg.tip.nextBudget} steps · 1.5x)`}
                  </button>
                  <button
                    type="button"
                    className="wg-mini-btn"
                    onClick={() =>
                      onRespondBudgetTip(
                        msg.id,
                        msg.tip!.kind === 'increase_budget' ? msg.tip!.nextBudget : 24,
                        'dismiss'
                      )
                    }
                  >
                    Dismiss
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
});

const StatusStrip = memo(function StatusStrip({
  shadowRootRef
}: {
  shadowRootRef: RefObject<ShadowRoot | null>;
}) {
  const [activeDrawer, setActiveDrawer] = useRecoilState(activeDrawerAtom);
  const status = useRecoilValue(headerStatusSelector);
  const actions = useWebgentActions(shadowRootRef);

  const toggleDrawer = (tab: 'mem' | 'plan' | 'skills') => {
    setActiveDrawer((prev) => (prev === tab ? 'none' : tab));
  };

  return (
    <div className="wg-status-strip">
      <span className="wg-status-text">
        {status.running && <span className="wg-spinner" aria-hidden="true" />}
        {status.statusText}
      </span>
      <div className="wg-strip-tabs">
        <span
          className={`wg-share-toggle-wrap${
            status.currentTabSyncing
              ? ` syncing${status.currentTabShared ? '' : ' is-muted'}`
              : ''
          }`}
        >
          <button
            type="button"
            className={`wg-tab-share-pill ${
              status.currentTabShared ? 'shared' : 'muted'
            }`}
            disabled={!status.currentTabScriptable}
            aria-pressed={status.currentTabShared}
            title={
              status.currentTabShared
                ? 'Current tab shared with agent (click to mute)'
                : 'Current tab not shared (click to share with agent)'
            }
            onClick={() => void actions.toggleCurrentTabSharedOptimistic()}
          >
            <span className="wg-tab-share-dot" />
            {status.currentTabShared ? 'Tab: Shared' : 'Share Tab'}
          </button>
        </span>
        <button
          type="button"
          className={`wg-knowledge-btn${status.showSteps ? ' active' : ''}`}
          title="Toggle step visibility"
          onClick={() => {
            void agentApi.setShowSteps(!status.showSteps).then((snap) => {
              if (snap) actions.applySnapshotFromBg(snap);
            });
          }}
        >
          STEPS
        </button>
        <button
          type="button"
          className={`wg-knowledge-btn${activeDrawer === 'plan' ? ' active' : ''}`}
          onClick={() => toggleDrawer('plan')}
        >
          {status.planText}
        </button>
        <button
          type="button"
          className={`wg-knowledge-btn${activeDrawer === 'mem' ? ' active' : ''}`}
          onClick={() => toggleDrawer('mem')}
        >
          {status.memText}
        </button>
        <button
          type="button"
          className={`wg-knowledge-btn${activeDrawer === 'skills' ? ' active' : ''}`}
          onClick={() => toggleDrawer('skills')}
        >
          {status.skillsText}
        </button>
      </div>
    </div>
  );
});

const ActiveDrawer = memo(function ActiveDrawer({
  shadowRootRef
}: {
  shadowRootRef: RefObject<ShadowRoot | null>;
}) {
  const activeDrawer = useRecoilValue(activeDrawerAtom);
  const planTree = useRecoilValue(planTreeSelector);
  const skills = useRecoilValue(skillsSelector);
  const knowledgePreview = useRecoilValue(knowledgePreviewAtom);
  const status = useRecoilValue(headerStatusSelector);
  const actions = useWebgentActions(shadowRootRef);

  useEffect(() => {
    if (activeDrawer === 'mem') {
      void actions.loadKnowledgePreview();
    }
  }, [activeDrawer, status.totalKnowledgeCount, actions]);

  return (
    <div className={`wg-knowledge-drawer${activeDrawer === 'none' ? ' hidden' : ''}`}>
      {activeDrawer === 'mem' && (
        <>
          {knowledgePreview.status === 'error' ? (
            <div style={{ color: '#7c828c' }}>Unavailable.</div>
          ) : knowledgePreview.items.length === 0 ? (
            <div style={{ color: '#7c828c' }}>Empty.</div>
          ) : (
            knowledgePreview.items.map((item) => (
              <div key={item.canonicalUrl} className="wg-k-item">
                <div className="wg-k-title">{item.title || item.canonicalUrl}</div>
                <div className="wg-k-meta">{item.canonicalUrl}</div>
                <div className="wg-k-summary">{item.summary}</div>
              </div>
            ))
          )}
        </>
      )}

      {activeDrawer === 'plan' && (
        <>
          {planTree.length === 0 ? (
            <div style={{ color: '#7c828c' }}>Empty.</div>
          ) : (
            renderPlanTree(planTree, 0)
          )}
        </>
      )}

      {activeDrawer === 'skills' && (
        <>
          {skills.length === 0 ? (
            <div style={{ color: '#7c828c' }}>Empty.</div>
          ) : (
            skills.map((sk) => (
              <div key={sk.id} className="wg-ses-row">
                <div className="wg-ses-meta">
                  <div className="wg-ses-title">
                    [{sk.source === 'builtin' ? 'STRAT' : 'SKILL'}] {sk.name}
                  </div>
                  <div className="wg-ses-sub">
                    {sk.toolSequence.map((s) => s.tool).join(' → ')}
                  </div>
                </div>
                {sk.source === 'learned' && (
                  <button
                    type="button"
                    className="wg-mini-btn"
                    onClick={() => {
                      void agentApi.deleteSkill(sk.id).then((snap) => {
                        if (snap) actions.applySnapshotFromBg(snap);
                      });
                    }}
                  >
                    ×
                  </button>
                )}
              </div>
            ))
          )}
        </>
      )}
    </div>
  );
});

const LivePreResponseBox = memo(function LivePreResponseBox() {
  const { running, visible, phase, steps } = useRecoilValue(liveStepsSelector);
  const [collapsed, setCollapsed] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!running) {
      setCollapsed(false);
    }
  }, [running]);

  useEffect(() => {
    if (visible && !collapsed && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [visible, collapsed, steps.length]);

  if (!visible) return null;

  const hasRunningStep = steps.some((s) => s.status === 'running');

  return (
    <div
      className="wg-msg assistant wg-pre-response-msg"
      data-testid="wg-pre-response-box"
      aria-live="polite"
    >
      <div className="wg-steps-box wg-live-steps" data-testid="wg-live-steps">
        <button
          type="button"
          className="wg-steps-toggle"
          onClick={() => setCollapsed((prev) => !prev)}
        >
          {!hasRunningStep && <span className="wg-spinner" aria-hidden="true" />}
          {collapsed ? '▸' : '▾'} {phase} • Steps ({steps.length})
        </button>
        <div
          ref={listRef}
          className={`wg-steps-list wg-live-steps-list${collapsed ? ' hidden' : ''}`}
        >
          {steps.map((s) => {
            const mark =
              s.status === 'running'
                ? '●'
                : s.status === 'completed'
                  ? '✓'
                  : s.status === 'decomposed'
                    ? '↳'
                    : '✕';
            const span = s.startedAt
              ? ` [${s.startedAt}${s.endedAt ? `→${s.endedAt}` : ''}]`
              : '';
            return (
              <div key={`live-${s.index}`} className={`wg-step-line ${s.status}`}>
                {s.status === 'running' && (
                  <span className="wg-spinner" aria-hidden="true" />
                )}
                {s.index}. [{mark}] {s.title}
                {s.detail ? ` — ${s.detail}` : ''}
                {span}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
});

const MessageList = memo(function MessageList({
  shadowRootRef
}: {
  shadowRootRef: RefObject<ShadowRoot | null>;
}) {
  const messages = useRecoilValue(chatMessagesSelector);
  const waitingForReply = useRecoilValue(isWaitingForReplySelector);
  const liveSteps = useRecoilValue(liveStepsSelector);
  const showSteps = useRecoilValue(showStepsSelector);
  const emptyCue = useRecoilValue(activeEmptyCueAtom);
  const expandedStepIdsList = useRecoilValue(expandedStepMsgIdsAtom);
  const collapsedStepIdsList = useRecoilValue(collapsedStepMsgIdsAtom);
  const actions = useWebgentActions(shadowRootRef);

  const messagesElRef = useRef<HTMLDivElement | null>(null);
  const expandedStepIds = useMemo(() => new Set(expandedStepIdsList), [expandedStepIdsList]);
  const collapsedStepIds = useMemo(() => new Set(collapsedStepIdsList), [collapsedStepIdsList]);

  useEffect(() => {
    const el = messagesElRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, waitingForReply, liveSteps.steps]);

  const handleToggleSteps = useCallback(
    (id: string) => actions.toggleMessageSteps(id),
    [actions]
  );

  const handleRespondSkillTip = useCallback(
    (messageId: string, skillId: string, action: 'accept' | 'dismiss') => {
      void agentApi
        .respondSkillTip(messageId, skillId, action)
        .then((snap) => {
          if (snap) actions.applySnapshotFromBg(snap);
        });
    },
    [actions]
  );

  const handleRespondBudgetTip = useCallback(
    (messageId: string, nextBudget: number, action: 'accept' | 'dismiss') => {
      void agentApi
        .respondBudgetTip(messageId, nextBudget, action)
        .then((snap) => {
          if (snap) actions.applySnapshotFromBg(snap);
        });
    },
    [actions]
  );

  return (
    <div ref={messagesElRef} className="wg-messages">
      {messages.length === 0 && !waitingForReply && !liveSteps.visible ? (
        <div className="wg-empty">{emptyCue}</div>
      ) : (
        <>
          {messages.map((msg) => (
            <MessageItem
              key={msg.id}
              msg={msg}
              defaultStepsOpen={showSteps}
              isExpandedOverride={expandedStepIds.has(msg.id)}
              isCollapsedOverride={collapsedStepIds.has(msg.id)}
              onToggleSteps={handleToggleSteps}
              onRespondSkillTip={handleRespondSkillTip}
              onRespondBudgetTip={handleRespondBudgetTip}
            />
          ))}
          {waitingForReply && (
            <div
              className="wg-msg assistant wg-waiting-msg"
              data-testid="wg-waiting-loader"
              aria-label="Waiting for response"
              aria-live="polite"
            >
              <span className="wg-loader-wave" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
            </div>
          )}
          <LivePreResponseBox />
        </>
      )}
    </div>
  );
});

const MessageComposer = memo(function MessageComposer({
  shadowRootRef,
  inputElRef,
  onCollapse
}: {
  shadowRootRef: RefObject<ShadowRoot | null>;
  inputElRef: RefObject<HTMLTextAreaElement>;
  onCollapse: () => void;
}) {
  const [promptDraft, setPromptDraft] = useRecoilState(promptDraftAtom);
  const running = useRecoilValue(isRunningSelector);
  const actions = useWebgentActions(shadowRootRef);

  return (
    <div className="wg-composer">
      <textarea
        ref={inputElRef}
        className="wg-input"
        rows={1}
        placeholder="Ask..."
        value={promptDraft}
        onChange={(e) => setPromptDraft(e.target.value)}
        onKeyDown={(e) => {
          stopHostKeyPropagation(e);
          if (e.key === 'Escape') {
            e.preventDefault();
            onCollapse();
            return;
          }
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            void actions.submitPrompt();
          }
        }}
        onKeyUp={stopHostKeyPropagation}
        onKeyPress={stopHostKeyPropagation}
      />
      <button
        type="button"
        className="wg-btn danger"
        style={{ display: running ? 'inline-block' : 'none' }}
        onClick={() => void agentApi.stopTask()}
      >
        Stop
      </button>
      <button
        type="button"
        className="wg-btn"
        disabled={running}
        style={{ display: running ? 'none' : 'inline-block' }}
        onClick={() => void actions.submitPrompt()}
      >
        Run
      </button>
    </div>
  );
});

interface ChatViewProps {
  shadowRootRef: RefObject<ShadowRoot | null>;
  inputElRef: RefObject<HTMLTextAreaElement>;
  onCollapse: () => void;
}

export const ChatView = memo(function ChatView({
  shadowRootRef,
  inputElRef,
  onCollapse
}: ChatViewProps) {
  const mainView = useRecoilValue(mainViewAtom);

  return (
    <div className={`wg-chat-view${mainView === 'chat' ? '' : ' hidden'}`}>
      <StatusStrip shadowRootRef={shadowRootRef} />
      <ActiveDrawer shadowRootRef={shadowRootRef} />
      <MessageList shadowRootRef={shadowRootRef} />
      <MessageComposer
        shadowRootRef={shadowRootRef}
        inputElRef={inputElRef}
        onCollapse={onCollapse}
      />
    </div>
  );
});
