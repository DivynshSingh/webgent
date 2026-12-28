import { browser } from '../../shared/browser.js';
import { formatTimeHms, type TimeSpan } from '../../shared/time.js';
import {
  SCHEMA_VERSION,
  type AgentActionRecord,
  type AgentPageContext,
  type AgentSessionMeta,
  type AgentSessionRecord,
  type ChatMessage,
  type LlmApiExchangeRecord,
  type PlanNode,
  type SessionArchiveExport,
  type TraceEvent,
  type TraceEventKind,
  type TraceToolCall
} from '../../shared/types.js';

const SESSIONS_INDEX_KEY = 'webgent_sessions_index_v1';
const sessionKey = (id: string) => `webgent_session_${id}`;
const llmUsageKey = (id: string) => `webgent_session_llm_${id}`;
const artifactKey = (id: string) => `webgent_artifact_${id}`;
const MAX_STORED_PAGE_CONTEXTS = 25;

interface SessionsIndex {
  schemaVersion: typeof SCHEMA_VERSION;
  activeSessionId: string;
  sessions: AgentSessionMeta[];
}

export function generateUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function toSessionMeta(session: AgentSessionRecord): AgentSessionMeta {
  return {
    schemaVersion: SCHEMA_VERSION,
    sessionId: session.sessionId,
    title: session.title,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    messageCount: session.messages.length,
    pageContextCount: session.pageContexts.length,
    traceCount: session.traceLog.length
  };
}

export class SessionStore {
  private index: SessionsIndex | null = null;
  private activeSession: AgentSessionRecord | null = null;
  private sessionCache = new Map<string, AgentSessionRecord>();
  private llmUsageCache = new Map<string, LlmApiExchangeRecord[]>();
  private initPromise: Promise<AgentSessionRecord> | null = null;
  private writeChain: Promise<void> = Promise.resolve();

  private enqueueWrite(fn: () => Promise<void>): Promise<void> {
    this.writeChain = this.writeChain.then(fn).catch(() => undefined);
    return this.writeChain;
  }

  /** Returns true when a persisted sessions index exists in local storage. */
  async hasStoredIndex(): Promise<boolean> {
    try {
      const res = await browser.storage.local.get(SESSIONS_INDEX_KEY);
      const idx = res[SESSIONS_INDEX_KEY] as Partial<SessionsIndex> | undefined;
      return Boolean(
        idx &&
          typeof idx === 'object' &&
          typeof idx.activeSessionId === 'string' &&
          Array.isArray(idx.sessions) &&
          idx.sessions.length > 0
      );
    } catch {
      return false;
    }
  }

  /** Ensures active session is initialized and all queued storage writes are committed. */
  async flush(): Promise<void> {
    await this.ensureLoaded();
    await this.writeChain;
  }

  async ensureLoaded(): Promise<AgentSessionRecord> {
    if (this.activeSession && this.index) return this.activeSession;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        const res = await browser.storage.local.get(SESSIONS_INDEX_KEY);
        const idx = res[SESSIONS_INDEX_KEY] as Partial<SessionsIndex> | undefined;
        if (
          idx &&
          typeof idx === 'object' &&
          typeof idx.activeSessionId === 'string' &&
          Array.isArray(idx.sessions) &&
          idx.sessions.length > 0
        ) {
          this.index = {
            schemaVersion: SCHEMA_VERSION,
            activeSessionId: idx.activeSessionId,
            sessions: idx.sessions
          };
          const loaded = await this.loadSessionRecord(idx.activeSessionId);
          if (loaded) {
            this.activeSession = loaded;
            this.sessionCache.set(loaded.sessionId, loaded);
            this.initPromise = null;
            return loaded;
          }
        }
      } catch {
        // Fall through to creating an initial session
      }

      const fresh = await this.createSessionInternal('Session 1');
      this.initPromise = null;
      return fresh;
    })();

    return this.initPromise;
  }

  private async loadSessionRecord(sessionId: string): Promise<AgentSessionRecord | null> {
    try {
      const key = sessionKey(sessionId);
      const res = await browser.storage.local.get(key);
      const raw = res[key] as Partial<AgentSessionRecord> | undefined;
      if (!raw || typeof raw !== 'object' || typeof raw.sessionId !== 'string') {
        return null;
      }
      const rawTyped = raw as Partial<AgentSessionRecord>;
      const validTraces = Array.isArray(raw.traceLog)
        ? raw.traceLog.filter(
            (t): t is TraceEvent =>
              Boolean(t) &&
              (t.kind === 'user_message' ||
                t.kind === 'agent_action' ||
                t.kind === 'error')
          )
        : [];
      const validContexts = Array.isArray(rawTyped.pageContexts)
        ? rawTyped.pageContexts.filter(
            (c): c is AgentPageContext =>
              Boolean(c) &&
              typeof c.url === 'string' &&
              typeof c.simplifiedDom === 'string'
          )
        : [];

      if (Array.isArray(rawTyped.llmApiUsage) && rawTyped.llmApiUsage.length > 0) {
        this.llmUsageCache.set(raw.sessionId, rawTyped.llmApiUsage);
      }

      const record: AgentSessionRecord = {
        schemaVersion: SCHEMA_VERSION,
        sessionId: raw.sessionId,
        title: raw.title ?? 'Session',
        createdAt: raw.createdAt ?? Date.now(),
        updatedAt: raw.updatedAt ?? Date.now(),
        sharedTabIds: Array.isArray(raw.sharedTabIds)
          ? raw.sharedTabIds.filter((id): id is number => typeof id === 'number')
          : [],
        messages: Array.isArray(raw.messages) ? raw.messages : [],
        planTree: Array.isArray(raw.planTree) ? raw.planTree : [],
        pageContexts: validContexts,
        traceLog: validTraces,
        actionsLedger: Array.isArray(rawTyped.actionsLedger)
          ? rawTyped.actionsLedger.slice(-30)
          : []
      };
      this.sessionCache.set(record.sessionId, record);
      return record;
    } catch {
      return null;
    }
  }

  private async resolveTargetSession(sessionId?: string): Promise<AgentSessionRecord> {
    const active = await this.ensureLoaded();
    if (!sessionId || sessionId === active.sessionId) {
      return active;
    }
    const cached = this.sessionCache.get(sessionId);
    if (cached) return cached;
    const loaded = await this.loadSessionRecord(sessionId);
    if (loaded) return loaded;
    return active;
  }

  private async persistSession(record: AgentSessionRecord): Promise<void> {
    if (!this.index) return;
    record.updatedAt = Date.now();
    this.sessionCache.set(record.sessionId, record);
    const sessionSnap = structuredClone(record);

    const meta = toSessionMeta(sessionSnap);
    const existingIdx = this.index.sessions.findIndex(
      (s) => s.sessionId === sessionSnap.sessionId
    );
    if (existingIdx >= 0) {
      this.index.sessions[existingIdx] = meta;
    } else {
      this.index.sessions.unshift(meta);
    }
    if (this.activeSession?.sessionId === sessionSnap.sessionId) {
      this.index.activeSessionId = sessionSnap.sessionId;
    }
    const indexSnap = structuredClone(this.index);

    await this.enqueueWrite(async () => {
      await browser.storage.local.set({
        [SESSIONS_INDEX_KEY]: indexSnap,
        [sessionKey(sessionSnap.sessionId)]: sessionSnap
      });
    });
  }

  private async createSessionInternal(
    title?: string
  ): Promise<AgentSessionRecord> {
    if (!this.index) {
      this.index = {
        schemaVersion: SCHEMA_VERSION,
        activeSessionId: '',
        sessions: []
      };
    }
    const nextNum = this.index.sessions.length + 1;
    const now = Date.now();
    const sessionId = generateUuid();
    const session: AgentSessionRecord = {
      schemaVersion: SCHEMA_VERSION,
      sessionId,
      title: title?.trim() || `Session ${nextNum}`,
      createdAt: now,
      updatedAt: now,
      sharedTabIds: [],
      messages: [],
      planTree: [],
      pageContexts: [],
      traceLog: [],
      actionsLedger: []
    };
    this.llmUsageCache.set(sessionId, []);

    this.activeSession = session;
    this.sessionCache.set(sessionId, session);
    this.index.activeSessionId = sessionId;
    this.index.sessions.unshift(toSessionMeta(session));

    const indexSnap = structuredClone(this.index);
    const sessionSnap = structuredClone(session);
    await this.enqueueWrite(async () => {
      await browser.storage.local.set({
        [SESSIONS_INDEX_KEY]: indexSnap,
        [sessionKey(sessionId)]: sessionSnap
      });
    });
    return session;
  }

  async createNewSession(title?: string): Promise<AgentSessionRecord> {
    await this.ensureLoaded();
    return this.createSessionInternal(title);
  }

  async switchSession(sessionId: string): Promise<AgentSessionRecord> {
    await this.ensureLoaded();
    if (this.activeSession?.sessionId === sessionId) {
      return this.activeSession;
    }
    const cached = this.sessionCache.get(sessionId);
    const loaded = cached ?? (await this.loadSessionRecord(sessionId));
    if (!loaded) {
      throw new Error(`Session ${sessionId} not found.`);
    }
    this.activeSession = loaded;
    this.sessionCache.set(sessionId, loaded);
    if (this.index) {
      this.index.activeSessionId = sessionId;
      const indexSnap = structuredClone(this.index);
      await this.enqueueWrite(async () => {
        await browser.storage.local.set({ [SESSIONS_INDEX_KEY]: indexSnap });
      });
    }
    return loaded;
  }

  async getSessionRecord(sessionId: string): Promise<AgentSessionRecord | null> {
    await this.ensureLoaded();
    if (this.activeSession?.sessionId === sessionId) return this.activeSession;
    return this.sessionCache.get(sessionId) ?? (await this.loadSessionRecord(sessionId));
  }

  async deleteSession(sessionId: string): Promise<AgentSessionRecord> {
    await this.ensureLoaded();
    const target =
      this.activeSession?.sessionId === sessionId
        ? this.activeSession
        : this.sessionCache.get(sessionId) ?? (await this.loadSessionRecord(sessionId));
    this.sessionCache.delete(sessionId);
    this.llmUsageCache.delete(sessionId);

    const keysToRemove = [sessionKey(sessionId), llmUsageKey(sessionId)];
    const legacyArtifacts = (target as { artifactIds?: unknown } | null)?.artifactIds;
    if (Array.isArray(legacyArtifacts)) {
      for (const artId of legacyArtifacts) {
        if (typeof artId === 'string') keysToRemove.push(artifactKey(artId));
      }
    }

    if (this.index) {
      this.index.sessions = this.index.sessions.filter((s) => s.sessionId !== sessionId);
    }

    await this.enqueueWrite(async () => {
      const storageLocal = browser.storage.local as unknown as {
        remove?: (keys: string | string[]) => Promise<void>;
      };
      if (typeof storageLocal.remove === 'function') {
        await storageLocal.remove(keysToRemove);
      }
    });

    if (this.index && this.index.sessions.length > 0) {
      const nextId =
        this.activeSession?.sessionId === sessionId
          ? this.index.sessions[0]!.sessionId
          : this.index.activeSessionId;
      const next = await this.loadSessionRecord(nextId);
      if (next) {
        this.activeSession = next;
        this.index.activeSessionId = next.sessionId;
        const indexSnap = structuredClone(this.index);
        await this.enqueueWrite(async () => {
          await browser.storage.local.set({ [SESSIONS_INDEX_KEY]: indexSnap });
        });
        return next;
      }
    }

    return this.createSessionInternal('Session 1');
  }

  async listSessions(): Promise<{
    activeSessionId: string;
    sessions: AgentSessionMeta[];
  }> {
    const active = await this.ensureLoaded();
    return {
      activeSessionId: active.sessionId,
      sessions: structuredClone(this.index?.sessions ?? [toSessionMeta(active)])
    };
  }

  async getActiveSession(): Promise<AgentSessionRecord> {
    return this.ensureLoaded();
  }

  async setSharedTabIds(tabIds: number[], sessionId?: string): Promise<void> {
    const session = await this.resolveTargetSession(sessionId);
    const next = Array.from(
      new Set(tabIds.filter((id): id is number => typeof id === 'number'))
    );
    const same =
      next.length === session.sharedTabIds.length &&
      next.every((id, idx) => id === session.sharedTabIds[idx]);
    if (same) return;
    session.sharedTabIds = next;
    await this.persistSession(session);
  }

  async renameSession(sessionId: string, title: string): Promise<AgentSessionMeta | null> {
    const cleaned = title.replace(/\s+/g, ' ').trim();
    await this.ensureLoaded();
    if (!cleaned) {
      const existing = this.index?.sessions.find((s) => s.sessionId === sessionId);
      return existing ? structuredClone(existing) : null;
    }

    const boundedTitle = cleaned.length <= 64 ? cleaned : `${cleaned.slice(0, 61)}…`;
    const cached =
      this.activeSession?.sessionId === sessionId
        ? this.activeSession
        : this.sessionCache.get(sessionId);
    if (cached) {
      cached.title = boundedTitle;
      await this.persistSession(cached);
      return structuredClone(toSessionMeta(cached));
    }

    const record = await this.loadSessionRecord(sessionId);
    if (!record || !this.index) return null;
    record.title = boundedTitle;
    await this.persistSession(record);
    return structuredClone(toSessionMeta(record));
  }

  async updateSessionTitleIfDefault(
    prompt: string,
    persist = true,
    sessionId?: string
  ): Promise<void> {
    const session = await this.resolveTargetSession(sessionId);
    if (/^Session \d+$/.test(session.title) && session.messages.length <= 1) {
      const cleaned = prompt.replace(/\s+/g, ' ').trim();
      if (cleaned) {
        session.title = cleaned.length <= 44 ? cleaned : `${cleaned.slice(0, 41)}…`;
        if (persist) {
          await this.persistSession(session);
        }
      }
    }
  }

  /**
   * Stores or refreshes only the compact simplified page context understood by the agent
   * (omitting full HTML or full browser-wide graph trees).
   */
  async upsertPageContext(
    input: {
      tabId: number;
      url: string;
      title: string;
      simplifiedDom: string;
    },
    sessionId?: string
  ): Promise<void> {
    const session = await this.resolveTargetSession(sessionId);
    const now = Date.now();
    const entry: AgentPageContext = {
      tabId: input.tabId,
      url: input.url,
      title: input.title,
      simplifiedDom: input.simplifiedDom,
      updatedAt: now,
      updatedAtTime: formatTimeHms(now)
    };
    const existingIdx = session.pageContexts.findIndex(
      (c) => (input.url && c.url === input.url) || c.tabId === input.tabId
    );
    if (existingIdx >= 0) {
      session.pageContexts[existingIdx] = entry;
    } else {
      session.pageContexts.push(entry);
      if (session.pageContexts.length > MAX_STORED_PAGE_CONTEXTS) {
        session.pageContexts.splice(
          0,
          session.pageContexts.length - MAX_STORED_PAGE_CONTEXTS
        );
      }
    }
    await this.persistSession(session);
  }

  private async loadLlmUsageList(sessionId: string): Promise<LlmApiExchangeRecord[]> {
    const cached = this.llmUsageCache.get(sessionId);
    if (cached) return cached;
    try {
      const key = llmUsageKey(sessionId);
      const res = await browser.storage.local.get(key);
      const raw = res[key];
      if (Array.isArray(raw)) {
        const list = raw as LlmApiExchangeRecord[];
        this.llmUsageCache.set(sessionId, list);
        return list;
      }
    } catch {
      // Ignore storage read errors
    }
    const empty: LlmApiExchangeRecord[] = [];
    this.llmUsageCache.set(sessionId, empty);
    return empty;
  }

  async appendLlmUsage(
    exchange: LlmApiExchangeRecord,
    sessionId?: string
  ): Promise<void> {
    const session = await this.resolveTargetSession(sessionId);
    const list = await this.loadLlmUsageList(session.sessionId);
    list.push(exchange);
    this.llmUsageCache.set(session.sessionId, list);
    const snap = structuredClone(list);
    await this.enqueueWrite(async () => {
      await browser.storage.local.set({ [llmUsageKey(session.sessionId)]: snap });
    });
  }

  async appendTrace(
    input: {
      kind: TraceEventKind;
      time?: string;
      startedAt?: string;
      endedAt?: string;
      durationMs?: number;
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
    },
    sessionId?: string
  ): Promise<TraceEvent> {
    const session = await this.resolveTargetSession(sessionId);
    const now = Date.now();
    const event: TraceEvent = {
      schemaVersion: SCHEMA_VERSION,
      traceId: generateUuid(),
      sessionId: session.sessionId,
      timestamp: now,
      time: input.time ?? formatTimeHms(now),
      kind: input.kind
    };
    if (input.startedAt !== undefined) event.startedAt = input.startedAt;
    if (input.endedAt !== undefined) event.endedAt = input.endedAt;
    if (input.durationMs !== undefined) event.durationMs = input.durationMs;
    if (input.step !== undefined) event.step = input.step;
    if (input.model !== undefined) event.model = input.model;
    if (input.latencyMs !== undefined) event.latencyMs = input.latencyMs;
    if (input.inWordCount !== undefined) event.inWordCount = input.inWordCount;
    if (input.outWordCount !== undefined) event.outWordCount = input.outWordCount;
    if (input.pageScan !== undefined) event.pageScan = input.pageScan;
    if (input.llm !== undefined) event.llm = input.llm;
    if (input.text !== undefined) event.text = input.text;
    if (input.reasoning !== undefined) event.reasoning = input.reasoning;
    if (input.output !== undefined) event.output = input.output;
    if (input.url !== undefined) event.url = input.url;
    if (input.tabId !== undefined) event.tabId = input.tabId;
    if (input.toolCalls && input.toolCalls.length > 0) {
      event.toolCalls = input.toolCalls;
    }

    session.traceLog.push(event);
    await this.persistSession(session);
    if (input.llmExchange) {
      await this.appendLlmUsage(input.llmExchange, session.sessionId);
    }
    return event;
  }

  async appendMessage(msg: ChatMessage, sessionId?: string): Promise<ChatMessage> {
    const session = await this.resolveTargetSession(sessionId);
    if (!msg.time) {
      msg.time = formatTimeHms(msg.timestamp);
    }
    session.messages.push(msg);
    await this.persistSession(session);
    return msg;
  }

  async updateMessageTipStatus(
    messageId: string,
    status: 'accepted' | 'dismissed',
    sessionId?: string
  ): Promise<void> {
    const session = await this.resolveTargetSession(sessionId);
    const target = session.messages.find((m) => m.id === messageId);
    if (target?.tip) {
      target.tip.status = status;
      await this.persistSession(session);
    }
  }

  async clearActiveMessages(): Promise<void> {
    const session = await this.ensureLoaded();
    session.messages = [];
    session.planTree = [];
    session.pageContexts = [];
    session.traceLog = [];
    delete session.llmApiUsage;
    this.llmUsageCache.set(session.sessionId, []);
    session.actionsLedger = [];
    await this.persistSession(session);
    await this.enqueueWrite(async () => {
      await browser.storage.local.set({ [llmUsageKey(session.sessionId)]: [] });
    });
  }

  async recordActionLedger(
    entry: {
      tool: string;
      detail: string;
      managedTabId?: number;
    },
    sessionId?: string
  ): Promise<void> {
    const session = await this.resolveTargetSession(sessionId);
    const now = Date.now();
    const list = session.actionsLedger ?? [];
    const item: AgentActionRecord = {
      timestamp: now,
      time: formatTimeHms(now),
      tool: entry.tool,
      detail: entry.detail
    };
    if (entry.managedTabId !== undefined) {
      item.managedTabId = entry.managedTabId;
    }
    list.push(item);
    session.actionsLedger = list.slice(-30);
    await this.persistSession(session);
  }

  async setPlanTree(planTree: PlanNode[], sessionId?: string): Promise<void> {
    const session = await this.resolveTargetSession(sessionId);
    session.planTree = structuredClone(planTree);
    await this.persistSession(session);
  }

  async exportArchive(sessionId?: string): Promise<SessionArchiveExport> {
    await this.ensureLoaded();
    const targetIds = sessionId
      ? [sessionId]
      : (this.index?.sessions ?? []).map((s) => s.sessionId);

    const bundles: AgentSessionRecord[] = [];
    for (const id of targetIds) {
      const record =
        this.activeSession?.sessionId === id
          ? structuredClone(this.activeSession)
          : this.sessionCache.has(id)
            ? structuredClone(this.sessionCache.get(id)!)
            : await this.loadSessionRecord(id);
      if (!record) continue;
      const usage = await this.loadLlmUsageList(id);
      bundles.push({
        ...record,
        llmApiUsage: structuredClone(usage)
      });
    }

    return {
      schemaVersion: SCHEMA_VERSION,
      exportKind: 'webgent-session-archive',
      exportedAt: new Date().toISOString(),
      sessions: bundles
    };
  }
}
