import { atom, selector } from 'recoil';
import {
  DEFAULT_PROVIDER_ID,
  getProviderDescriptor
} from '../shared/llmProviders.js';
import type {
  AgentSessionMeta,
  AgentSettings,
  BrowserStateGraph,
  PageKnowledge,
  ParserCapabilityDescriptor,
  ToolFamilyDescriptor,
  ToolStrategy,
  ToolSuggestion,
  VaultEntryMeta
} from '../shared/types.js';

const DEFAULT_PROVIDER = getProviderDescriptor(DEFAULT_PROVIDER_ID);

export const DEFAULT_INVOKE_URL = DEFAULT_PROVIDER.defaultInvokeUrl;
export const DEFAULT_MODEL = DEFAULT_PROVIDER.defaultModel;

export const settingsFormAtom = atom<AgentSettings>({
  key: 'webgent-options/settingsForm',
  default: {
    provider: DEFAULT_PROVIDER_ID,
    invokeUrl: DEFAULT_INVOKE_URL,
    model: DEFAULT_MODEL,
    apiKey: '',
    providerConfigs: {},
    maxSteps: 16,
    maxCrawlPages: 10,
    temperature: 1,
    topP: 1,
    maxTokens: 2048,
    stream: true,
    reasoningEffort: 'high',
    hoverExpand: false,
    crtSize: 72,
    showSteps: true
  }
});

export const saveStatusAtom = atom<string>({
  key: 'webgent-options/saveStatus',
  default: ''
});

export const exportStatusAtom = atom<string>({
  key: 'webgent-options/exportStatus',
  default: ''
});

export const sessionsStateAtom = atom<{
  activeSessionId: string;
  sessions: AgentSessionMeta[];
}>({
  key: 'webgent-options/sessionsState',
  default: {
    activeSessionId: '',
    sessions: []
  }
});

export const sessionSearchAtom = atom<string>({
  key: 'webgent-options/sessionSearch',
  default: ''
});

export const editingOptionsSessionIdAtom = atom<string | null>({
  key: 'webgent-options/editingSessionId',
  default: null
});

export const graphSummaryAtom = atom<BrowserStateGraph | null>({
  key: 'webgent-options/graphSummary',
  default: null
});

export const optionsTabAtom = atom<'deck' | 'capabilities' | 'vault'>({
  key: 'webgent-options/activeTab',
  default: 'deck'
});

export const vaultEntriesAtom = atom<VaultEntryMeta[]>({
  key: 'webgent-options/vaultEntries',
  default: []
});

export const vaultFileSchemeAllowedAtom = atom<boolean | undefined>({
  key: 'webgent-options/vaultFileSchemeAllowed',
  default: undefined
});

export const vaultSearchAtom = atom<string>({
  key: 'webgent-options/vaultSearch',
  default: ''
});

export const filteredVaultEntriesSelector = selector<{
  entries: VaultEntryMeta[];
  totalCount: number;
}>({
  key: 'webgent-options/filteredVaultEntries',
  get: ({ get }) => {
    const all = get(vaultEntriesAtom);
    const q = get(vaultSearchAtom).trim().toLowerCase();
    if (!q) return { entries: all, totalCount: all.length };
    return {
      entries: all.filter(
        (e) =>
          e.label.toLowerCase().includes(q) ||
          e.desc.toLowerCase().includes(q) ||
          e.tags.some((t) => t.toLowerCase().includes(q)) ||
          (e.fileName ?? '').toLowerCase().includes(q) ||
          e.uuid.toLowerCase().includes(q)
      ),
      totalCount: all.length
    };
  }
});

export const capabilitiesStateAtom = atom<{
  toolFamilies: ToolFamilyDescriptor[];
  parsers: ParserCapabilityDescriptor[];
  skills: ToolStrategy[];
  suggestions: ToolSuggestion[];
}>({
  key: 'webgent-options/capabilities',
  default: {
    toolFamilies: [],
    parsers: [],
    skills: [],
    suggestions: []
  }
});

export const filteredOptionsSessionsSelector = selector<{
  activeSessionId: string;
  sessions: AgentSessionMeta[];
  totalCount: number;
}>({
  key: 'webgent-options/filteredSessions',
  get: ({ get }) => {
    const { activeSessionId, sessions } = get(sessionsStateAtom);
    const query = get(sessionSearchAtom).trim().toLowerCase();
    if (!query) {
      return { activeSessionId, sessions, totalCount: sessions.length };
    }
    return {
      activeSessionId,
      sessions: sessions.filter(
        (s) =>
          s.title.toLowerCase().includes(query) ||
          s.sessionId.toLowerCase().includes(query)
      ),
      totalCount: sessions.length
    };
  }
});

export const memorySummarySelector = selector<{
  tabCount: number;
  nodeCount: number;
  edgeCount: number;
  items: PageKnowledge[];
}>({
  key: 'webgent-options/memorySummary',
  get: ({ get }) => {
    const graph = get(graphSummaryAtom);
    if (!graph) {
      return { tabCount: 0, nodeCount: 0, edgeCount: 0, items: [] };
    }
    const items = Object.values(graph.knowledgeByUrl).sort(
      (a, b) => b.updatedAt - a.updatedAt
    );
    return {
      tabCount: Object.keys(graph.tabs).length,
      nodeCount: items.length,
      edgeCount: graph.edges.length,
      items
    };
  }
});
