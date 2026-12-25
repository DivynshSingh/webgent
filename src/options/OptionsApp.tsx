import type { FormEvent } from 'react';
import { useCallback, useEffect, useState } from 'react';
import { useRecoilState, useRecoilValue, useSetRecoilState } from 'recoil';
import { SessionStore } from '../background/sessions/sessionStore.js';
import { browser, browserDownloads } from '../shared/browser.js';
import {
  buildExportFilename,
  completeExportResponseDetailed,
  serializeJsonToBlob,
  triggerObjectUrlAnchorDownload,
  type ExportResult
} from '../shared/download.js';
import {
  getProviderDescriptor,
  LLM_PROVIDERS,
  type LLMProviderId
} from '../shared/llmProviders.js';
import type {
  CapabilitiesResponse,
  ExportSessionsResponse,
  GraphSummaryResponse,
  SessionsListResponse
} from '../shared/messages.js';
import type { AgentSettings, ReasoningEffort } from '../shared/types.js';
import {
  capabilitiesStateAtom,
  editingOptionsSessionIdAtom,
  exportStatusAtom,
  filteredOptionsSessionsSelector,
  graphSummaryAtom,
  memorySummarySelector,
  optionsTabAtom,
  saveStatusAtom,
  sessionSearchAtom,
  sessionsStateAtom,
  settingsFormAtom
} from './state.js';

async function triggerExport(sessionId?: string): Promise<ExportResult> {
  try {
    const storageGet = (
      browser as unknown as {
        storage?: { local?: { get?: (...args: unknown[]) => Promise<unknown> } };
      }
    ).storage?.local?.get;

    if (
      typeof storageGet === 'function' &&
      typeof URL.createObjectURL === 'function'
    ) {
      await browser.runtime
        .sendMessage({ type: 'FLUSH_SESSIONS_OPT' })
        .catch(() => undefined);

      const localStore = new SessionStore();
      if (await localStore.hasStoredIndex()) {
        const archive = await localStore.exportArchive(sessionId);
        if (archive.sessions.length > 0) {
          const filename = buildExportFilename(sessionId);
          const blob = serializeJsonToBlob(archive);
          const blobUrl = URL.createObjectURL(blob);
          window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);

          const dl = await browserDownloads.downloadUrlDetailed(blobUrl, filename);
          if (dl.ok) return { ok: true };

          const anchorRes = triggerObjectUrlAnchorDownload(blobUrl, filename, false);
          if (anchorRes.ok) return { ok: true };

          return {
            ok: false,
            error: anchorRes.error ?? dl.error ?? 'Download failed'
          };
        }
      }
    }

    const res = (await browser.runtime.sendMessage(
      sessionId
        ? { type: 'EXPORT_SESSIONS_OPT', sessionId }
        : { type: 'EXPORT_SESSIONS_OPT' }
    )) as ExportSessionsResponse | undefined;
    return completeExportResponseDetailed(res);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function useExportRunner() {
  const [exportStatus, setExportStatus] = useRecoilState(exportStatusAtom);

  const runExport = useCallback(
    async (sessionId?: string) => {
      setExportStatus('Exporting...');
      const result = await triggerExport(sessionId);
      if (result.ok) {
        setExportStatus('EXPORTED');
        window.setTimeout(() => setExportStatus(''), 2500);
      } else {
        setExportStatus(result.error ? `ERR: ${result.error}` : 'ERR');
        window.setTimeout(() => setExportStatus(''), 5000);
      }
    },
    [setExportStatus]
  );

  return { exportStatus, runExport };
}

function SettingsSection() {
  const [form, setForm] = useRecoilState(settingsFormAtom);
  const [saveStatus, setSaveStatus] = useRecoilState(saveStatusAtom);
  const activeDescriptor = getProviderDescriptor(form.provider);

  const updateField = <K extends keyof AgentSettings>(key: K, value: AgentSettings[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleProviderChange = (nextProvider: LLMProviderId) => {
    const nextDescriptor = getProviderDescriptor(nextProvider);
    setForm((prev) => ({
      ...prev,
      provider: nextProvider,
      invokeUrl: nextDescriptor.defaultInvokeUrl,
      model: nextDescriptor.defaultModel,
      apiKey: '',
      providerConfigs: {}
    }));
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSaveStatus('Saving...');
    const invokeUrl = form.invokeUrl.trim() || activeDescriptor.defaultInvokeUrl;
    const model = form.model.trim() || activeDescriptor.defaultModel;
    const apiKey = form.apiKey.trim();

    const payload: AgentSettings = {
      ...form,
      provider: form.provider,
      invokeUrl,
      model,
      apiKey,
      providerConfigs: apiKey
        ? {
            [form.provider]: { invokeUrl, model, apiKey }
          }
        : {},
      maxTokens: Number(form.maxTokens) || 2048,
      maxSteps: Number(form.maxSteps) || 16,
      maxCrawlPages: Number(form.maxCrawlPages) || 10,
      crtSize: Number(form.crtSize) || 72
    };

    void browser.runtime
      .sendMessage({ type: 'SAVE_SETTINGS', settings: payload })
      .then(() => {
        setSaveStatus('SAVED');
        window.setTimeout(() => setSaveStatus(''), 2500);
      })
      .catch((err) => {
        setSaveStatus(`ERR: ${err instanceof Error ? err.message : String(err)}`);
      });
  };

  const modelDatalistId = `webgent-models-${form.provider}`;

  return (
    <section className="card">
      <div className="head-row">
        <h1>Webgent // Deck</h1>
      </div>

      <form onSubmit={handleSubmit}>
        <div className="grid">
          <label>
            Provider
            <select
              data-field="provider"
              value={form.provider}
              onChange={(e) => handleProviderChange(e.target.value as LLMProviderId)}
            >
              {LLM_PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>

          <label>
            Endpoint
            <input
              type="url"
              data-field="invokeUrl"
              placeholder={activeDescriptor.defaultInvokeUrl}
              value={form.invokeUrl}
              onChange={(e) => updateField('invokeUrl', e.target.value)}
              required
            />
          </label>

          <label>
            Model
            <input
              type="text"
              data-field="model"
              list={activeDescriptor.recommendedModels ? modelDatalistId : undefined}
              placeholder={activeDescriptor.defaultModel}
              value={form.model}
              onChange={(e) => updateField('model', e.target.value)}
              required
            />
            {activeDescriptor.recommendedModels && (
              <datalist id={modelDatalistId}>
                {activeDescriptor.recommendedModels.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            )}
          </label>

          <label>
            Key
            <input
              type="password"
              data-field="apiKey"
              placeholder={activeDescriptor.keyPlaceholder}
              value={form.apiKey}
              onChange={(e) => updateField('apiKey', e.target.value)}
            />
          </label>

          <label>
            Reasoning
            <select
              value={form.reasoningEffort}
              onChange={(e) =>
                updateField('reasoningEffort', e.target.value as ReasoningEffort)
              }
            >
              <option value="high">high</option>
              <option value="medium">medium</option>
              <option value="low">low</option>
              <option value="none">none</option>
            </select>
          </label>

          <label>
            Stream
            <select
              value={String(form.stream)}
              onChange={(e) => updateField('stream', e.target.value === 'true')}
            >
              <option value="true">on</option>
              <option value="false">off</option>
            </select>
          </label>

          <label>
            Temperature
            <input
              type="number"
              step="0.1"
              min="0"
              max="2"
              value={form.temperature}
              onChange={(e) => updateField('temperature', Number(e.target.value))}
            />
          </label>

          <label>
            TopP
            <input
              type="number"
              step="0.05"
              min="0.05"
              max="1"
              value={form.topP}
              onChange={(e) => updateField('topP', Number(e.target.value))}
            />
          </label>

          <label>
            Tokens
            <input
              type="number"
              min="256"
              max="32768"
              value={form.maxTokens}
              onChange={(e) => updateField('maxTokens', Number(e.target.value))}
            />
          </label>

          <label>
            Steps
            <input
              type="number"
              min="2"
              max="60"
              value={form.maxSteps}
              onChange={(e) => updateField('maxSteps', Number(e.target.value))}
            />
          </label>

          <label>
            Pages
            <input
              type="number"
              min="1"
              max="25"
              value={form.maxCrawlPages}
              onChange={(e) => updateField('maxCrawlPages', Number(e.target.value))}
            />
          </label>

          <label>
            Hover
            <select
              value={String(form.hoverExpand)}
              onChange={(e) => updateField('hoverExpand', e.target.value === 'true')}
            >
              <option value="false">off</option>
              <option value="true">on</option>
            </select>
          </label>

          <label>
            Size
            <input
              type="number"
              min="48"
              max="140"
              step="2"
              value={form.crtSize}
              onChange={(e) => updateField('crtSize', Number(e.target.value))}
            />
          </label>

          <label>
            Trace
            <select
              value={String(form.showSteps)}
              onChange={(e) => updateField('showSteps', e.target.value !== 'false')}
            >
              <option value="true">on</option>
              <option value="false">off</option>
            </select>
          </label>
        </div>

        <div className="row">
          <span className="status">{saveStatus}</span>
          <button type="submit" className="btn">
            Save
          </button>
        </div>
      </form>
    </section>
  );
}

function SessionsSection({ onReloadSessions }: { onReloadSessions: () => Promise<void> }) {
  const [searchQuery, setSearchQuery] = useRecoilState(sessionSearchAtom);
  const [editingId, setEditingId] = useRecoilState(editingOptionsSessionIdAtom);
  const [renameDraft, setRenameDraft] = useState('');
  const { exportStatus, runExport } = useExportRunner();
  const { activeSessionId, sessions, totalCount } = useRecoilValue(
    filteredOptionsSessionsSelector
  );

  const commitRename = (sessionId: string, prevTitle: string) => {
    const trimmed = renameDraft.trim();
    setEditingId(null);
    if (!trimmed || trimmed === prevTitle) return;
    void browser.runtime
      .sendMessage({ type: 'RENAME_SESSION_OPT', sessionId, title: trimmed })
      .then(() => onReloadSessions());
  };

  return (
    <section className="card">
      <div className="head-row">
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <h2>Sessions</h2>
          {exportStatus && <span className="status">{exportStatus}</span>}
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <input
            type="search"
            className="k-search"
            placeholder="Search sessions..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          <button
            type="button"
            className="btn"
            onClick={() => {
              void browser.runtime
                .sendMessage({ type: 'CREATE_SESSION_OPT' })
                .then(() => onReloadSessions());
            }}
          >
            New
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => void runExport(undefined)}
          >
            Export
          </button>
        </div>
      </div>

      <div className="knowledge-list">
        {sessions.length === 0 ? (
          <div style={{ color: '#7c828c' }}>
            {totalCount === 0 ? 'Empty.' : 'No match.'}
          </div>
        ) : (
          sessions.map((s) => (
            <div key={s.sessionId} className="k-card">
              <div className="k-head">
                <div>
                  {editingId === s.sessionId ? (
                    <input
                      type="text"
                      className="k-inline-input"
                      autoFocus
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitRename(s.sessionId, s.title);
                        } else if (e.key === 'Escape') {
                          setEditingId(null);
                        }
                      }}
                      onBlur={() => commitRename(s.sessionId, s.title)}
                    />
                  ) : (
                    <div className="k-title">
                      {s.sessionId === activeSessionId ? '▶ ' : ''}
                      {s.title}
                    </div>
                  )}
                  <div className="k-url">
                    {`${s.sessionId} · ${s.messageCount} msgs · ${s.pageContextCount} pages · ${s.traceCount} trace`}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '6px' }}>
                  {s.sessionId !== activeSessionId && (
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        void browser.runtime
                          .sendMessage({
                            type: 'SWITCH_SESSION_OPT',
                            sessionId: s.sessionId
                          })
                          .then(() => onReloadSessions());
                      }}
                    >
                      Load
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setRenameDraft(s.title);
                      setEditingId(s.sessionId);
                    }}
                  >
                    Rename
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void runExport(s.sessionId)}
                  >
                    JSON
                  </button>
                  <button
                    type="button"
                    className="btn danger"
                    onClick={() => {
                      void browser.runtime
                        .sendMessage({
                          type: 'DELETE_SESSION_OPT',
                          sessionId: s.sessionId
                        })
                        .then(() => onReloadSessions());
                    }}
                  >
                    Delete
                  </button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </section>
  );
}

function MemorySection({ onReloadGraph }: { onReloadGraph: () => Promise<void> }) {
  const { tabCount, nodeCount, edgeCount, items } = useRecoilValue(memorySummarySelector);

  return (
    <section className="card">
      <div className="head-row">
        <h2>Memory</h2>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            className="btn"
            onClick={() => void onReloadGraph()}
          >
            Sync
          </button>
          <button
            type="button"
            className="btn danger"
            onClick={() => {
              void browser.runtime
                .sendMessage({ type: 'CLEAR_ALL_KNOWLEDGE' })
                .then(() => onReloadGraph());
            }}
          >
            Purge
          </button>
        </div>
      </div>

      <div className="stats-bar">
        {`TABS ${tabCount}  ·  NODES ${nodeCount}  ·  EDGES ${edgeCount}`}
      </div>

      <div className="knowledge-list">
        {items.length === 0 ? (
          <div style={{ color: '#7c828c' }}>Empty.</div>
        ) : (
          items.map((item) => (
            <div key={item.canonicalUrl} className="k-card">
              <div className="k-head">
                <div>
                  <div className="k-title">{item.title || item.canonicalUrl}</div>
                  <div className="k-url">{item.canonicalUrl}</div>
                </div>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    void browser.runtime
                      .sendMessage({
                        type: 'DELETE_KNOWLEDGE_URL',
                        url: item.canonicalUrl
                      })
                      .then(() => onReloadGraph());
                  }}
                >
                  Delete
                </button>
              </div>
              <p className="k-summary">{item.summary}</p>
              {item.keyFacts.length > 0 && (
                <ul className="k-facts">
                  {item.keyFacts.slice(0, 6).map((fact, idx) => (
                    <li key={idx}>{fact}</li>
                  ))}
                </ul>
              )}
            </div>
          ))
        )}
      </div>
    </section>
  );
}

function CapabilitiesSection({
  onReload
}: {
  onReload: () => Promise<void>;
}) {
  const { toolFamilies, parsers, skills, suggestions } =
    useRecoilValue(capabilitiesStateAtom);

  const respondSuggestion = (
    suggestionId: string,
    action: 'approve' | 'dismiss' | 'delete'
  ) => {
    void browser.runtime
      .sendMessage({ type: 'RESPOND_TOOL_SUGGESTION', suggestionId, action })
      .then(() => onReload());
  };

  return (
    <div className="cap-columns">
      <section className="card">
        <div className="head-row">
          <h2>Capabilities</h2>
          <button type="button" className="btn" onClick={() => void onReload()}>
            Refresh
          </button>
        </div>

        <div className="stats-bar">
          {`FAMILIES ${toolFamilies.length} · PARSERS ${parsers.length} · SKILLS ${skills.length}`}
        </div>

        <div className="knowledge-list">
          {toolFamilies.map((fam) => (
            <div key={fam.id} className="k-card">
              <div className="k-title">{fam.name}</div>
              <div className="k-url">{fam.description}</div>
              <div style={{ marginTop: '8px', display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                {fam.tools.map((t) => (
                  <span key={t.name} className="cap-pill" title={t.description}>
                    {t.name}
                  </span>
                ))}
              </div>
            </div>
          ))}

          {parsers.length > 0 && (
            <div className="k-card">
              <div className="k-title">Document Parsers (IPageParser)</div>
              {parsers.map((p) => (
                <div key={p.id} style={{ marginTop: '6px' }}>
                  <span className="cap-pill">{p.name}</span>
                  <span className="k-url">
                    [{p.supportedKinds.join(', ')}] — {p.description}
                  </span>
                </div>
              ))}
            </div>
          )}

          {skills.length > 0 && (
            <div className="k-card">
              <div className="k-title">Skills & Tool-Strategies</div>
              {skills.map((sk) => (
                <div key={sk.id} style={{ marginTop: '6px' }}>
                  <span className="cap-pill">{sk.source}</span>
                  <span style={{ color: '#eceef1', fontSize: '12px' }}>{sk.name}</span>
                  <div className="k-url">
                    {sk.toolSequence.map((s) => s.tool).join(' → ')}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="card">
        <div className="head-row">
          <h2>Suggested Tools</h2>
          <span className="status">{`${suggestions.length} pending/saved`}</span>
        </div>

        <div className="knowledge-list">
          {suggestions.length === 0 ? (
            <div style={{ color: '#7c828c' }}>
              No tool suggestions yet. Agent proposes missing capabilities (e.g. calculator, pdf_parser) here via suggest_tool.
            </div>
          ) : (
            suggestions.map((sug) => (
              <div key={sug.id} className="k-card">
                <div className="k-head">
                  <div>
                    <div className="k-title">
                      {sug.name}{' '}
                      <span className="cap-pill">{sug.category}</span>
                      <span className="cap-pill">{sug.status}</span>
                    </div>
                    <div className="k-url">{`Requested ${sug.requestCount}x`}</div>
                  </div>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    {sug.status !== 'approved' && (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => respondSuggestion(sug.id, 'approve')}
                      >
                        Approve
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn danger"
                      onClick={() => respondSuggestion(sug.id, 'delete')}
                    >
                      Remove
                    </button>
                  </div>
                </div>
                <p className="k-summary">{sug.reason}</p>
                {sug.sampleUseCase && (
                  <div className="k-url">{`Use: ${sug.sampleUseCase}`}</div>
                )}
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}

export function OptionsApp() {
  const [activeTab, setActiveTab] = useRecoilState(optionsTabAtom);
  const setSettingsForm = useSetRecoilState(settingsFormAtom);
  const setSessionsState = useSetRecoilState(sessionsStateAtom);
  const setGraphSummary = useSetRecoilState(graphSummaryAtom);
  const setCapabilities = useSetRecoilState(capabilitiesStateAtom);
  const capabilities = useRecoilValue(capabilitiesStateAtom);

  const loadSettings = useCallback(async () => {
    const settings = (await browser.runtime.sendMessage({
      type: 'GET_SETTINGS'
    })) as AgentSettings;
    if (settings) {
      const descriptor = getProviderDescriptor(settings.provider);
      setSettingsForm({
        ...settings,
        invokeUrl: settings.invokeUrl || descriptor.defaultInvokeUrl,
        model: settings.model || descriptor.defaultModel
      });
    }
  }, [setSettingsForm]);

  const loadGraphSummary = useCallback(async () => {
    const res = (await browser.runtime.sendMessage({
      type: 'GET_GRAPH_SUMMARY'
    })) as GraphSummaryResponse;
    if (res?.ok) {
      setGraphSummary(res.graph);
    }
  }, [setGraphSummary]);

  const loadSessions = useCallback(async () => {
    const res = (await browser.runtime.sendMessage({
      type: 'GET_SESSIONS_LIST'
    })) as SessionsListResponse;
    if (res?.ok) {
      setSessionsState({
        activeSessionId: res.activeSessionId,
        sessions: res.sessions
      });
    }
  }, [setSessionsState]);

  const loadCapabilities = useCallback(async () => {
    const res = (await browser.runtime.sendMessage({
      type: 'GET_CAPABILITIES'
    })) as CapabilitiesResponse | undefined;
    if (res?.ok) {
      setCapabilities({
        toolFamilies: res.toolFamilies ?? [],
        parsers: res.parsers ?? [],
        skills: res.skills ?? [],
        suggestions: res.suggestions ?? []
      });
    }
  }, [setCapabilities]);

  const reloadAllData = useCallback(async () => {
    await Promise.all([loadGraphSummary(), loadSessions(), loadCapabilities()]);
  }, [loadGraphSummary, loadSessions, loadCapabilities]);

  const { runExport } = useExportRunner();

  useEffect(() => {
    void Promise.all([
      loadSettings(),
      loadGraphSummary(),
      loadSessions(),
      loadCapabilities()
    ]);
    const params = new URLSearchParams(window.location.search);
    const exportTarget = params.get('exportSession');
    if (exportTarget) {
      void runExport(exportTarget === 'all' ? undefined : exportTarget);
    }
  }, [loadSettings, loadGraphSummary, loadSessions, loadCapabilities, runExport]);

  return (
    <main className="container">
      <nav className="nav-tabs" aria-label="Options sections">
        <button
          type="button"
          className={`nav-tab${activeTab === 'deck' ? ' active' : ''}`}
          onClick={() => setActiveTab('deck')}
        >
          Deck
        </button>
        <button
          type="button"
          className={`nav-tab${activeTab === 'capabilities' ? ' active' : ''}`}
          onClick={() => setActiveTab('capabilities')}
        >
          {`Capabilities${
            capabilities.suggestions.length > 0
              ? ` (${capabilities.suggestions.length} suggested)`
              : ''
          }`}
        </button>
      </nav>

      {activeTab === 'deck' ? (
        <>
          <SettingsSection />
          <SessionsSection onReloadSessions={loadSessions} />
          <MemorySection onReloadGraph={reloadAllData} />
        </>
      ) : (
        <CapabilitiesSection onReload={loadCapabilities} />
      )}
    </main>
  );
}
