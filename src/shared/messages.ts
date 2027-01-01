import type {
  ActionResult,
  AgentSessionMeta,
  AgentSettings,
  BrowserStateGraph,
  CardPrefs,
  CompressedDomGraph,
  DomContentBlock,
  PageKnowledge,
  ParserCapabilityDescriptor,
  SessionArchiveExport,
  SharedTabEntry,
  ToolFamilyDescriptor,
  ToolStrategy,
  ToolSuggestion,
  UiSnapshot
} from './types.js';

export type ContentToBgMessage =
  | { type: 'GET_UI_STATE' }
  | { type: 'RUN_AGENT_TASK'; prompt: string }
  | { type: 'STOP_AGENT_TASK' }
  | { type: 'CLEAR_CHAT' }
  | { type: 'NEW_SESSION'; title?: string }
  | { type: 'SWITCH_SESSION'; sessionId: string }
  | { type: 'RENAME_SESSION'; sessionId: string; title: string }
  | { type: 'DELETE_SESSION'; sessionId: string }
  | { type: 'EXPORT_SESSION'; sessionId?: string }
  | { type: 'RESPOND_SKILL_TIP'; messageId: string; skillId: string; action: 'accept' | 'dismiss' }
  | {
      type: 'RESPOND_BUDGET_TIP';
      messageId: string;
      nextBudget: number;
      action: 'accept' | 'dismiss';
    }
  | { type: 'DELETE_SKILL'; skillId: string }
  | { type: 'TOGGLE_SHOW_STEPS'; showSteps: boolean }
  | { type: 'GET_TAB_SHARING' }
  | { type: 'SET_TAB_SHARED'; tabId: number; shared: boolean }
  | { type: 'TOGGLE_CURRENT_TAB_SHARED'; shared?: boolean }
  | { type: 'SET_ALL_TABS_SHARED'; shared: boolean; exceptTabId?: number }
  | { type: 'CLEAR_KNOWLEDGE'; url?: string }
  | { type: 'GET_PAGE_KNOWLEDGE_PREVIEW'; url: string }
  | { type: 'OPEN_OPTIONS' }
  | { type: 'SAVE_CARD_PREFS'; prefs: CardPrefs }
  | { type: 'GET_CARD_PREFS' };

export type BgToContentMessage =
  | { type: 'PING' }
  | { type: 'TOGGLE_CARD'; expanded?: boolean }
  | { type: 'SCAN_DOM'; maxNodes?: number; maxContentChars?: number; includeHtml?: boolean }
  | { type: 'READ_TEXT_CHUNK'; offset: number; limit: number }
  | {
      type: 'SCROLL_PAGE';
      direction?: 'up' | 'down' | 'top' | 'bottom';
      amount?: number;
      nodeId?: number;
    }
  | { type: 'FIND_IN_PAGE'; query: string; highlight?: boolean; limit?: number }
  | { type: 'CLICK_ELEMENT'; nodeId: number }
  | { type: 'EDIT_ELEMENT'; nodeId: number; value: string; submit?: boolean }
  | {
      type: 'FILL_FROM_VAULT';
      nodeId: number;
      value: string;
      uuid: string;
      submit?: boolean;
    }
  | {
      type: 'UPLOAD_FROM_VAULT';
      nodeId: number;
      fileName: string;
      mimeType: string;
      bytesBase64: string;
      uuid: string;
    }
  | {
      type: 'APPLY_PAGE_STYLE';
      css: string;
      styleId?: string;
      targetNodeId?: number;
    }
  | { type: 'UI_STATE_SYNC'; snapshot: UiSnapshot };

export type OptionsToBgMessage =
  | { type: 'GET_SETTINGS' }
  | { type: 'SAVE_SETTINGS'; settings: AgentSettings }
  | { type: 'GET_GRAPH_SUMMARY' }
  | { type: 'GET_SESSIONS_LIST' }
  | { type: 'CREATE_SESSION_OPT'; title?: string }
  | { type: 'SWITCH_SESSION_OPT'; sessionId: string }
  | { type: 'RENAME_SESSION_OPT'; sessionId: string; title: string }
  | { type: 'DELETE_SESSION_OPT'; sessionId: string }
  | { type: 'EXPORT_SESSIONS_OPT'; sessionId?: string }
  | { type: 'FLUSH_SESSIONS_OPT' }
  | { type: 'CLEAR_ALL_KNOWLEDGE' }
  | { type: 'DELETE_KNOWLEDGE_URL'; url: string }
  | { type: 'GET_CAPABILITIES' }
  | {
      type: 'RESPOND_TOOL_SUGGESTION';
      suggestionId: string;
      action: 'approve' | 'dismiss' | 'delete';
    }
  | { type: 'GET_VAULT_ENTRIES' }
  | {
      type: 'SAVE_VAULT_TEXT_ENTRY';
      uuid?: string;
      label: string;
      desc: string;
      tags: string[];
      value: string;
    }
  | {
      type: 'SAVE_VAULT_FILE_ENTRY';
      uuid?: string;
      label: string;
      desc: string;
      tags: string[];
      fileName?: string;
      mimeType?: string;
      fileSize?: number;
      bytesBase64?: string;
      localPath?: string;
    }
  | { type: 'REVEAL_VAULT_ENTRY'; uuid: string }
  | { type: 'DELETE_VAULT_ENTRY'; uuid: string }
  | { type: 'CLEAR_VAULT' };

export type AnyRuntimeMessage =
  | ContentToBgMessage
  | BgToContentMessage
  | OptionsToBgMessage;

export interface ReadTextChunkResponse {
  ok: boolean;
  totalBlocks: number;
  offset: number;
  blocks: DomContentBlock[];
}

export interface ScanDomResponse {
  ok: boolean;
  graph?: CompressedDomGraph;
  error?: string;
}

export interface PageKnowledgePreviewResponse {
  ok: boolean;
  knowledge: PageKnowledge | null;
  relatedKnowledge: PageKnowledge[];
}

export interface GraphSummaryResponse {
  ok: boolean;
  graph: BrowserStateGraph;
}

export interface SessionsListResponse {
  ok: boolean;
  activeSessionId: string;
  sessions: AgentSessionMeta[];
}

export interface ExportSessionsResponse {
  ok: boolean;
  filename: string;
  downloaded?: boolean;
  deferredToOptions?: boolean;
  archive?: SessionArchiveExport;
  error?: string;
}

export interface TabSharingResponse {
  ok: boolean;
  supportsTabGroups?: boolean;
  tabs: SharedTabEntry[];
}

export interface CapabilitiesResponse {
  ok: boolean;
  toolFamilies: ToolFamilyDescriptor[];
  parsers: ParserCapabilityDescriptor[];
  skills: ToolStrategy[];
  suggestions: ToolSuggestion[];
}

export interface VaultEntriesResponse {
  ok: boolean;
  entries: import('./types.js').VaultEntryMeta[];
  fileSchemeAllowed?: boolean;
}

export type GenericActionResponse = ActionResult;
