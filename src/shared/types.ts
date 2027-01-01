import type { LLMProviderId } from './llmProviders.js';
import type { TimeSpan } from './time.js';

export const SCHEMA_VERSION = '1.0.0' as const;

export type ReasoningEffort = 'none' | 'low' | 'medium' | 'high';

export interface ProviderConfigEntry {
  invokeUrl: string;
  model: string;
  apiKey: string;
}

export interface AgentSettings {
  provider: LLMProviderId;
  invokeUrl: string;
  model: string;
  apiKey: string;
  providerConfigs?: Partial<Record<LLMProviderId, ProviderConfigEntry>>;
  maxSteps: number;
  maxCrawlPages: number;
  temperature: number;
  topP: number;
  maxTokens: number;
  stream: boolean;
  reasoningEffort: ReasoningEffort;
  hoverExpand: boolean;
  crtSize: number;
  showSteps: boolean;
}

export interface PublicSettingsSummary {
  configured: boolean;
  provider: LLMProviderId;
  model: string;
  maxSteps: number;
  maxCrawlPages: number;
  hoverExpand: boolean;
  crtSize: number;
  showSteps: boolean;
}

export interface CardPrefs {
  expanded: boolean;
  x: number | null;
  y: number | null;
  width: number;
  height: number;
}

export interface DomViewport {
  width: number;
  height: number;
  scrollX: number;
  scrollY: number;
  scrollWidth: number;
  scrollHeight: number;
  scrollProgressPct: number;
}

export interface DomNodeAttrs {
  href?: string;
  type?: string;
  name?: string;
  placeholder?: string;
  ariaLabel?: string;
  description?: string;
  value?: string;
  valueText?: string;
  level?: number;
  editable?: boolean;
  disabled?: boolean;
  readonly?: boolean;
  required?: boolean;
  invalid?: boolean;
  focused?: boolean;
  checked?: boolean | 'mixed';
  selected?: boolean;
  expanded?: boolean;
  pressed?: boolean | 'mixed';
  current?: string;
  inShadowDom?: boolean;
  inIframe?: boolean;
}

export interface DomNodeSummary {
  id: number;
  parentId: number | null;
  tag: string;
  role: string;
  text: string;
  attrs?: DomNodeAttrs;
  interactive: boolean;
  visible: boolean;
  depth: number;
}

export interface DomLink {
  nodeId: number;
  text: string;
  href: string;
  sameOrigin: boolean;
  section?: string;
}

export interface DomContentBlock {
  nodeId: number;
  tag: string;
  section: string;
  text: string;
}

export interface DomStats {
  totalElementsScanned: number;
  keptNodes: number;
  excludedCanvasCount: number;
  interactiveCount: number;
  linkCount: number;
  truncated: boolean;
  shadowRootsTraversed?: number;
  iframesTraversed?: number;
  axMode?: 'wai-aria';
}

export interface CompressedDomGraph {
  scanId: string;
  url: string;
  canonicalUrl: string;
  title: string;
  capturedAt: number;
  viewport: DomViewport;
  stats: DomStats;
  nodes: DomNodeSummary[];
  links: DomLink[];
  contentBlocks: DomContentBlock[];
  rawHtml?: string;
}

export interface KnowledgeSection {
  heading: string;
  excerpt: string;
}

export interface PageKnowledge {
  url: string;
  canonicalUrl: string;
  title: string;
  summary: string;
  keyFacts: string[];
  sections: KnowledgeSection[];
  tags: string[];
  rawExcerpt: string;
  sourceTabId: number | null;
  parentUrl: string | null;
  capturedAt: number;
  updatedAt: number;
}

export type TabNodeStatus = 'loading' | 'ready' | 'closed' | 'error';

export interface TabStateNode {
  tabId: number;
  windowId: number;
  groupId: number | null;
  isManaged: boolean;
  parentTabId: number | null;
  url: string;
  canonicalUrl: string;
  title: string;
  status: TabNodeStatus;
  lastScannedAt: number | null;
  domSubgraph: CompressedDomGraph | null;
  knowledge: PageKnowledge | null;
}

export interface GraphEdge {
  id: string;
  fromTabId: number | null;
  fromUrl: string;
  toTabId: number | null;
  toUrl: string;
  linkText: string;
  relation: 'opened_link' | 'explored_link' | 'navigated';
  createdAt: number;
}

export interface AgentTabGroupState {
  groupId: number | null;
  windowId: number | null;
  managedTabIds: number[];
}

export interface SharedTabEntry {
  tabId: number;
  windowId: number;
  title: string;
  url: string;
  active: boolean;
  isManaged: boolean;
  shared: boolean;
  groupId?: number | null;
  groupTitle?: string;
  groupColor?: string;
}

export interface BrowserStateGraph {
  version: number;
  activeTabId: number | null;
  tabs: Record<string, TabStateNode>;
  knowledgeByUrl: Record<string, PageKnowledge>;
  edges: GraphEdge[];
  agentTabGroup: AgentTabGroupState;
  sharedTabIds?: number[];
  openTabCount?: number;
  updatedAt: number;
}

export type ChatRole = 'user' | 'assistant' | 'status' | 'error';

export interface ToolStrategyStep {
  tool: string;
  purpose: string;
  argsHint?: Record<string, unknown>;
}

export interface ToolSuggestion {
  schemaVersion: typeof SCHEMA_VERSION;
  id: string;
  name: string;
  category: string;
  reason: string;
  sampleUseCase?: string;
  status: 'suggested' | 'approved' | 'dismissed';
  requestCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface ToolFamilyDescriptor {
  id: string;
  name: string;
  description: string;
  tools: Array<{ name: string; description: string }>;
}

export interface ParserCapabilityDescriptor {
  id: string;
  name: string;
  supportedKinds: string[];
  description: string;
}

export interface LlmApiRequestLog {
  sentAt: string;
  timestamp: number;
  time: string;
  wordCount: number;
  data: Record<string, unknown>;
}

export interface LlmApiResponseLog {
  receivedAt: string;
  timestamp: number;
  time: string;
  wordCount: number;
  data: Record<string, unknown>;
}

export interface LlmApiExchangeRecord {
  schemaVersion: typeof SCHEMA_VERSION;
  exchangeId: string;
  step?: number;
  provider: LLMProviderId;
  model: string;
  durationMs: number;
  'llm api req': LlmApiRequestLog;
  'llm api resp': LlmApiResponseLog;
}

export interface ToolStrategy {
  schemaVersion: typeof SCHEMA_VERSION;
  id: string;
  name: string;
  description: string;
  source: 'builtin' | 'learned';
  status: 'proposed' | 'approved' | 'dismissed';
  toolSequence: ToolStrategyStep[];
  createdAt: number;
  updatedAt: number;
  usageCount: number;
}

export interface ExecutedStep {
  index: number;
  kind: 'plan' | 'tool' | 'decompose' | 'strategy';
  title: string;
  detail: string;
  toolName?: string;
  status: 'running' | 'completed' | 'failed' | 'decomposed';
  startedAt?: string;
  endedAt?: string;
  durationMs?: number;
}

export type AgentTip =
  | {
      kind: 'promote_skill';
      skillId: string;
      name: string;
      description: string;
      toolSequence: ToolStrategyStep[];
      promptText: string;
      status: 'pending' | 'accepted' | 'dismissed';
    }
  | {
      kind: 'increase_budget';
      currentBudget: number;
      nextBudget: number;
      promptText: string;
      status: 'pending' | 'accepted' | 'dismissed';
    };

export interface ChatMessage {
  id: string;
  role: ChatRole;
  text: string;
  timestamp: number;
  time?: string;
  startedAt?: string;
  endedAt?: string;
  durationMs?: number;
  steps?: ExecutedStep[];
  tip?: AgentTip;
  meta?: {
    phase?: string;
    urlsExplored?: string[];
    knowledgeSaved?: number;
  };
}

export type PlanNodeStatus =
  | 'pending'
  | 'in_progress'
  | 'completed'
  | 'decomposed'
  | 'blocked_on_user'
  | 'failed';

export interface AgentActionRecord {
  timestamp: number;
  time: string;
  tool: string;
  detail: string;
  managedTabId?: number;
}

export interface PlanNode {
  schemaVersion: typeof SCHEMA_VERSION;
  id: string;
  parentId: string | null;
  depth: number;
  title: string;
  goal: string;
  successCriteria: string;
  status: PlanNodeStatus;
  attempts: number;
  resultSummary?: string;
  subtasks: PlanNode[];
  linkedRevisionIds: string[];
  linkedArtifactIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface ContextGraphChange {
  tabId: number;
  changeType:
    | 'tab_added'
    | 'tab_updated'
    | 'tab_removed'
    | 'tab_activated'
    | 'dom_scanned'
    | 'dom_mutated'
    | 'knowledge_saved'
    | 'group_updated';
  url?: string;
  detail: string;
}

/** Simplified page context that was fed to or handled by the agent. */
export interface AgentPageContext {
  tabId: number;
  url: string;
  title: string;
  simplifiedDom: string;
  updatedAt: number;
  updatedAtTime?: string;
}

export interface TraceToolCall {
  name: string;
  args: Record<string, unknown>;
  result: string;
  isError?: boolean;
  startedAt?: string;
  endedAt?: string;
  durationMs?: number;
}

export type TraceEventKind = 'user_message' | 'agent_action' | 'error';

export interface TraceEvent {
  schemaVersion: typeof SCHEMA_VERSION;
  traceId: string;
  sessionId: string;
  timestamp: number;
  time?: string;
  startedAt?: string;
  endedAt?: string;
  durationMs?: number;
  kind: TraceEventKind;
  step?: number;
  model?: string;
  latencyMs?: number;
  inWordCount?: number;
  outWordCount?: number;
  llmExchange?: LlmApiExchangeRecord;
  pageScan?: TimeSpan;
  llm?: TimeSpan;
  text?: string;
  reasoning?: string;
  output?: string;
  url?: string;
  tabId?: number;
  toolCalls?: TraceToolCall[];
}

export interface AgentSessionMeta {
  schemaVersion: typeof SCHEMA_VERSION;
  sessionId: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  pageContextCount: number;
  traceCount: number;
}

export interface AgentSessionRecord {
  schemaVersion: typeof SCHEMA_VERSION;
  sessionId: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  sharedTabIds: number[];
  messages: ChatMessage[];
  planTree: PlanNode[];
  pageContexts: AgentPageContext[];
  traceLog: TraceEvent[];
  llmApiUsage?: LlmApiExchangeRecord[];
  actionsLedger?: AgentActionRecord[];
}

export type ExportedSessionBundle = AgentSessionRecord;

export interface SessionArchiveExport {
  schemaVersion: typeof SCHEMA_VERSION;
  exportKind: 'webgent-session-archive';
  exportedAt: string;
  sessions: ExportedSessionBundle[];
}

export interface AgentRunState {
  runId: string | null;
  running: boolean;
  phase: string;
  detail: string;
  step: number;
  maxSteps: number;
  activeManagedTabs: number;
  liveSteps?: ExecutedStep[];
  startedAt: number | null;
  updatedAt: number;
}

export interface UiSnapshot {
  settings: PublicSettingsSummary;
  runState: AgentRunState;
  activeSessionId: string;
  activeSessionTitle: string;
  sessions: AgentSessionMeta[];
  planTree: PlanNode[];
  skills?: ToolStrategy[];
  messages: ChatMessage[];
  currentPageKnowledgeCount: number;
  totalKnowledgeCount: number;
  openTabCount: number;
  sharedTabCount?: number;
  excludedTabCount?: number;
  currentTabId?: number | null;
  currentTabShared?: boolean;
  currentTabScriptable?: boolean;
}

export interface FindMatch {
  nodeId: number;
  tag: string;
  text: string;
  snippet: string;
  rect: {
    top: number;
    left: number;
    width: number;
    height: number;
  };
}

export interface ActionResult {
  ok: boolean;
  message: string;
  urlChanged?: boolean;
  newUrl?: string;
  targetSelector?: string;
  beforeHtml?: string;
  afterHtml?: string;
  viewport?: DomViewport;
  matches?: FindMatch[];
  domGraph?: CompressedDomGraph;
}

export type VaultEntryKind = 'text' | 'file';

export interface VaultEntryMeta {
  uuid: string;
  label: string;
  desc: string;
  tags: string[];
  kind: VaultEntryKind;
  fileName?: string;
  mimeType?: string;
  fileSize?: number;
  hasLocalPath?: boolean;
  hasFileBlob?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface VaultEntryPrivate extends VaultEntryMeta {
  value?: string;
  localPath?: string;
}

export interface VaultSearchHit {
  uuid: string;
  label: string;
  desc: string;
  tags: string[];
  kind: VaultEntryKind;
  fileName?: string;
  mimeType?: string;
}
