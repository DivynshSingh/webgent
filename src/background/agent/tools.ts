import { browser, canonicalizeUrl, isScriptableUrl } from '../../shared/browser.js';
import type { ReadTextChunkResponse } from '../../shared/messages.js';
import type {
  AgentSettings,
  CompressedDomGraph,
  KnowledgeSection
} from '../../shared/types.js';
import type { StateGraphStore } from '../graph/stateGraphStore.js';
import type { SessionStore } from '../sessions/sessionStore.js';
import type { ToolSuggestionStore } from '../skills/toolSuggestionStore.js';
import type { TabManager } from '../tabs/tabManager.js';
import type { DataVaultStore } from '../vault/dataVaultStore.js';
import {
  defaultParserRegistry,
  detectDocumentKindFromUrl,
  formatCompressedDomForLLM,
  type ParserFormatHint
} from './parsers/parserRegistry.js';

export { ADAPTIVE_PLAN_TOOLS, AGENT_TOOLS, getToolFamilies } from './toolDefinitions.js';
export { formatCompressedDomForLLM };

export interface ToolExecutionContext {
  activeTabId: number;
  activeWindowId: number;
  activeUrl: string;
  settings: AgentSettings;
  store: StateGraphStore;
  tabManager: TabManager;
  sessionStore?: SessionStore;
  toolSuggestionStore?: ToolSuggestionStore;
  dataVaultStore?: DataVaultStore;
  targetSessionId?: string;
  planNodeId?: string | null;
  signal: AbortSignal;
  onProgress: (phase: string, detail: string, managedCount?: number) => Promise<void>;
  registerManagedTab: (tabId: number, keepOpen?: boolean) => void;
  unregisterManagedTab: (tabId: number) => void;
}

export interface ToolExecutionOutcome {
  content: string;
  isError?: boolean;
  scannedTabId?: number;
  urlsExplored?: string[];
  knowledgeSaved?: number;
}

/**
 * Executes a single browser, DOM, regex-extraction, or knowledge tool call on
 * behalf of `AgentCoordinator`.
 */
export async function executeAgentTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolExecutionContext
): Promise<ToolExecutionOutcome> {
  const resolveTabId = (): number =>
    typeof args.tabId === 'number' && Number.isFinite(args.tabId)
      ? args.tabId
      : ctx.activeTabId;

  const savePageContext = async (
    tabId: number,
    graph: CompressedDomGraph | undefined,
    fallback?: { url: string; title: string; simplifiedOutput: string }
  ) => {
    const simplifiedDom = graph
      ? formatCompressedDomForLLM(graph)
      : fallback?.simplifiedOutput ?? '';
    await ctx.sessionStore?.upsertPageContext(
      {
        tabId,
        url: graph?.url ?? fallback?.url ?? '',
        title: graph?.title ?? fallback?.title ?? '',
        simplifiedDom
      },
      ctx.targetSessionId
    );
    return simplifiedDom;
  };

  const resolveTabUrl = async (tabId: number): Promise<string> => {
    const snap = await ctx.store.getGraphSnapshot();
    const fromStore = snap.tabs[String(tabId)]?.url;
    if (fromStore) return fromStore;
    const fromTab = await browser.tabs.get(tabId).catch(() => null);
    if (fromTab?.url) return fromTab.url;
    return tabId === ctx.activeTabId ? ctx.activeUrl : '';
  };

  let outcome: ToolExecutionOutcome;

  switch (name) {
    case 'get_browser_graph': {
      await ctx.tabManager.syncAllTabs();
      const summary = await ctx.store.getCompactGraphSummary();
      outcome = { content: JSON.stringify(summary, null, 2) };
      break;
    }

    case 'open_tab': {
      const explicitUrl = typeof args.url === 'string' ? args.url.trim() : '';
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      const keepOpen = args.keepOpen !== false;
      const targetUrl = explicitUrl
        ? explicitUrl
        : query
          ? `https://www.google.com/search?q=${encodeURIComponent(query)}`
          : '';
      if (!targetUrl || !isScriptableUrl(targetUrl)) {
        outcome = {
          content: 'Provide a valid http/https url or non-empty search query for open_tab.',
          isError: true
        };
        break;
      }

      const detected = detectDocumentKindFromUrl(targetUrl);
      if (!defaultParserRegistry.resolve(detected.kind, 'auto')) {
        const msg = `Unsupported file type (${detected.label}) at ${targetUrl}. Suggest a parser via suggest_tool if needed and continue.`;
        outcome = { content: msg, isError: true };
        break;
      }

      await ctx.onProgress('Open', query || targetUrl, 1);
      const { tabId } = await ctx.tabManager.openManagedTabInGroup({
        url: targetUrl,
        parentTabId: ctx.activeUrl ? ctx.activeTabId : null,
        parentUrl: ctx.activeUrl,
        windowId: ctx.activeWindowId,
        activate: false
      });
      ctx.registerManagedTab(tabId, keepOpen);
      await ctx.tabManager.waitForTabLoad(tabId);
      const parsed = await defaultParserRegistry.parsePage(
        { tabId, url: targetUrl, signal: ctx.signal },
        { tabManager: ctx.tabManager, store: ctx.store }
      );
      const simplifiedOutput = parsed.ok
        ? await savePageContext(tabId, parsed.domGraph, {
            url: parsed.url,
            title: parsed.title,
            simplifiedOutput: parsed.simplifiedOutput
          })
        : parsed.simplifiedOutput;
      await ctx.sessionStore?.recordActionLedger(
        {
          tool: 'open_tab',
          detail: `${targetUrl} -> tab #${tabId} (auto-purged at task end)`,
          managedTabId: tabId
        },
        ctx.targetSessionId
      );
      outcome = {
        content: parsed.ok
          ? `OPENED MANAGED TAB #${tabId} (${parsed.kind})\n${simplifiedOutput}`
          : simplifiedOutput,
        isError: !parsed.ok,
        scannedTabId: tabId,
        urlsExplored: parsed.ok ? [parsed.url || targetUrl] : []
      };
      break;
    }

    case 'close_tab': {
      const tabId = typeof args.tabId === 'number' ? args.tabId : -1;
      const closed = await ctx.tabManager.closeManagedTab(tabId);
      if (closed) {
        ctx.unregisterManagedTab(tabId);
        await ctx.sessionStore?.recordActionLedger(
          {
            tool: 'close_tab',
            detail: `Closed managed tab #${tabId}`,
            managedTabId: tabId
          },
          ctx.targetSessionId
        );
      }
      outcome = closed
        ? { content: `Closed managed tab #${tabId}.` }
        : {
            content: `Cannot close tab #${tabId}: only agent-managed Webgent tabs can be closed.`,
            isError: true
          };
      break;
    }

    case 'scan_page': {
      const tabId = resolveTabId();
      const format: ParserFormatHint =
        args.format === 'xml' || args.format === 'html' ? args.format : 'auto';
      await ctx.onProgress('Scan', `Reading #${tabId}`);
      const url = await resolveTabUrl(tabId);
      const parsed = await defaultParserRegistry.parsePage(
        { tabId, url, format, signal: ctx.signal },
        { tabManager: ctx.tabManager, store: ctx.store }
      );
      if (!parsed.ok) {
        outcome = { content: parsed.simplifiedOutput, isError: true };
        break;
      }
      const simplifiedOutput = await savePageContext(tabId, parsed.domGraph, {
        url: parsed.url,
        title: parsed.title,
        simplifiedOutput: parsed.simplifiedOutput
      });
      outcome = { content: simplifiedOutput, scannedTabId: tabId };
      break;
    }

    case 'read_page_content': {
      const tabId = resolveTabId();
      const offset = typeof args.offset === 'number' ? args.offset : 0;
      const limit = typeof args.limit === 'number' ? args.limit : 30;
      const res = await ctx.tabManager.sendToTab<ReadTextChunkResponse>(tabId, {
        type: 'READ_TEXT_CHUNK',
        offset,
        limit
      });
      outcome = { content: JSON.stringify(res, null, 2) };
      break;
    }

    case 'find_on_page': {
      const tabId = resolveTabId();
      const query = typeof args.query === 'string' ? args.query : '';
      await ctx.onProgress('Find', `Searching "${query}"`);
      const res = await ctx.tabManager.runTabAction(tabId, {
        type: 'FIND_IN_PAGE',
        query,
        highlight: args.highlight !== false
      });
      outcome = { content: JSON.stringify(res, null, 2), isError: !res.ok };
      break;
    }

    case 'extract_page_data': {
      const tabId = resolveTabId();
      const pattern = typeof args.pattern === 'string' ? args.pattern : '';
      if (!pattern) {
        outcome = { content: 'Regex pattern is required.', isError: true };
        break;
      }
      const flags = typeof args.flags === 'string' && args.flags ? args.flags : 'gi';
      const target =
        args.target === 'text' || args.target === 'links' ? args.target : 'all';
      const limit =
        typeof args.limit === 'number' ? Math.max(1, Math.min(50, args.limit)) : 25;

      let re: RegExp;
      try {
        re = new RegExp(pattern, flags.includes('g') ? flags : `${flags}g`);
      } catch (err) {
        outcome = {
          content: `Invalid regex "${pattern}": ${err instanceof Error ? err.message : String(err)}`,
          isError: true
        };
        break;
      }

      const state = await ctx.store.getGraphSnapshot();
      let graph = state.tabs[String(tabId)]?.domSubgraph ?? null;
      if (!graph) {
        const url = await resolveTabUrl(tabId);
        const parsed = await defaultParserRegistry.parsePage(
          { tabId, url, signal: ctx.signal },
          { tabManager: ctx.tabManager, store: ctx.store }
        );
        if (!parsed.ok || !parsed.domGraph) {
          outcome = {
            content: parsed.simplifiedOutput || `Cannot extract from tab #${tabId}.`,
            isError: true
          };
          break;
        }
        graph = parsed.domGraph;
      }

      const matches: Array<{
        source: string;
        nodeId?: number;
        match: string;
        context: string;
      }> = [];
      if (target !== 'links') {
        for (const block of graph.contentBlocks) {
          re.lastIndex = 0;
          let m: RegExpExecArray | null;
          while ((m = re.exec(block.text)) !== null) {
            matches.push({
              source: 'text',
              nodeId: block.nodeId,
              match: m[0],
              context: block.text.slice(0, 180)
            });
            if (matches.length >= limit) break;
            if (m[0].length === 0) re.lastIndex += 1;
          }
          if (matches.length >= limit) break;
        }
      }
      if (target !== 'text' && matches.length < limit) {
        for (const link of graph.links) {
          const combined = `${link.text} ${link.href}`;
          re.lastIndex = 0;
          const m = re.exec(combined);
          if (m) {
            matches.push({
              source: 'link',
              nodeId: link.nodeId,
              match: m[0],
              context: `${link.text} -> ${link.href}`
            });
            if (matches.length >= limit) break;
          }
        }
      }
      outcome = {
        content: JSON.stringify({ tabId, count: matches.length, matches }, null, 2)
      };
      break;
    }

    case 'scroll_page': {
      const tabId = resolveTabId();
      const msg: {
        type: 'SCROLL_PAGE';
        direction?: 'up' | 'down' | 'top' | 'bottom';
        amount?: number;
        nodeId?: number;
      } = { type: 'SCROLL_PAGE' };

      if (
        args.direction === 'up' ||
        args.direction === 'down' ||
        args.direction === 'top' ||
        args.direction === 'bottom'
      ) {
        msg.direction = args.direction;
      }
      if (typeof args.amount === 'number') msg.amount = args.amount;
      if (typeof args.nodeId === 'number') msg.nodeId = args.nodeId;

      const res = await ctx.tabManager.runTabAction(tabId, msg);
      outcome = { content: JSON.stringify(res, null, 2), isError: !res.ok };
      break;
    }

    case 'click_element': {
      const tabId = resolveTabId();
      const nodeId = typeof args.nodeId === 'number' ? args.nodeId : -1;
      await ctx.onProgress('Click', `Node #${nodeId}`);
      const res = await ctx.tabManager.runTabAction(tabId, {
        type: 'CLICK_ELEMENT',
        nodeId
      });
      if (res.ok && res.urlChanged) {
        await ctx.tabManager.waitForTabLoad(tabId, 10000).catch(() => undefined);
      }
      if (res.ok) {
        await ctx.sessionStore?.recordActionLedger(
          {
            tool: 'click_element',
            detail: `tab #${tabId} #${nodeId}: ${res.message}`
          },
          ctx.targetSessionId
        );
      }
      const { beforeHtml: _b, afterHtml: _a, ...compactRes } = res;
      outcome = {
        content: JSON.stringify(compactRes, null, 2),
        isError: !res.ok
      };
      break;
    }

    case 'edit_element': {
      const tabId = resolveTabId();
      const nodeId = typeof args.nodeId === 'number' ? args.nodeId : -1;
      const value = typeof args.value === 'string' ? args.value : '';
      await ctx.onProgress('Edit', `Node #${nodeId}`);
      const msg: {
        type: 'EDIT_ELEMENT';
        nodeId: number;
        value: string;
        submit?: boolean;
      } = {
        type: 'EDIT_ELEMENT',
        nodeId,
        value
      };
      if (typeof args.submit === 'boolean') msg.submit = args.submit;
      const res = await ctx.tabManager.runTabAction(tabId, msg);
      if (res.ok) {
        await ctx.sessionStore?.recordActionLedger({
          tool: 'edit_element',
          detail: `tab #${tabId} #${nodeId}: ${res.message}`
        });
      }
      const { beforeHtml: _b, afterHtml: _a, ...compactRes } = res;
      outcome = {
        content: JSON.stringify(compactRes, null, 2),
        isError: !res.ok
      };
      break;
    }

    case 'apply_page_style': {
      const tabId = resolveTabId();
      const css = typeof args.css === 'string' ? args.css : '';
      await ctx.onProgress('Style', 'Applying page CSS');
      const styleMsg: {
        type: 'APPLY_PAGE_STYLE';
        css: string;
        styleId?: string;
        targetNodeId?: number;
      } = {
        type: 'APPLY_PAGE_STYLE',
        css
      };
      if (typeof args.styleId === 'string') styleMsg.styleId = args.styleId;
      if (typeof args.targetNodeId === 'number') styleMsg.targetNodeId = args.targetNodeId;

      const res = await ctx.tabManager.runTabAction(tabId, styleMsg);
      if (res.ok) {
        await ctx.sessionStore?.recordActionLedger({
          tool: 'apply_page_style',
          detail: `tab #${tabId} ${styleMsg.styleId ?? 'inline'}: ${res.message}`
        });
      }
      const { beforeHtml: _b, afterHtml: _a, ...compactRes } = res;
      outcome = {
        content: JSON.stringify(compactRes, null, 2),
        isError: !res.ok
      };
      break;
    }

    case 'explore_links_in_tab_group': {
      const rawUrls = Array.isArray(args.urls)
        ? args.urls.filter((u): u is string => typeof u === 'string')
        : [];
      const reason = typeof args.reason === 'string' ? args.reason : 'Exploring linked pages';
      const keepOpen = args.keepOpen === true;

      const uniqueUrls: string[] = [];
      const seen = new Set<string>();
      for (const u of rawUrls) {
        if (!isScriptableUrl(u)) continue;
        const canon = canonicalizeUrl(u);
        if (seen.has(canon)) continue;
        seen.add(canon);
        uniqueUrls.push(u);
      }

      if (uniqueUrls.length === 0) {
        outcome = {
          content: 'No valid http/https URLs were provided to explore.',
          isError: true
        };
        break;
      }

      const cap = ctx.settings.maxCrawlPages;
      const limitedUrls = uniqueUrls.slice(0, cap);
      const skippedCount = Math.max(0, uniqueUrls.length - limitedUrls.length);

      const results: Array<{
        url: string;
        title?: string;
        status: 'ok' | 'error';
        excerpt?: string;
        sections?: KnowledgeSection[];
        error?: string;
      }> = [];

      const batchSize = 3;
      let knowledgeSaved = 0;

      for (let i = 0; i < limitedUrls.length; i += batchSize) {
        if (ctx.signal.aborted) break;
        const batch = limitedUrls.slice(i, i + batchSize);
        await ctx.onProgress(
          'Explore',
          `${reason} (${Math.min(i + batch.length, limitedUrls.length)}/${limitedUrls.length})`,
          batch.length
        );

        const openedTabs: Array<{ url: string; tabId: number }> = [];
        for (const targetUrl of batch) {
          if (ctx.signal.aborted) break;
          const preCheck = detectDocumentKindFromUrl(targetUrl);
          if (preCheck.kind === 'xml') {
            const xmlParsed = await defaultParserRegistry.parsePage(
              { tabId: ctx.activeTabId, url: targetUrl, format: 'xml', signal: ctx.signal },
              { tabManager: ctx.tabManager, store: ctx.store }
            );
            if (xmlParsed.ok && xmlParsed.domGraph) {
              const graph = xmlParsed.domGraph;
              await savePageContext(ctx.activeTabId, graph);
              const excerpt = graph.contentBlocks.map((b) => b.text).join('\n').slice(0, 6000);
              const sections = buildSectionsFromBlocks(graph.contentBlocks);
              await ctx.store.savePageKnowledge({
                url: graph.url || targetUrl,
                title: graph.title || targetUrl,
                summary: buildAutoSummary(graph.title, graph.contentBlocks),
                keyFacts: graph.links.slice(0, 8).map((l) => l.href),
                sections: sections.slice(0, 8),
                tags: ['xml', 'explored'],
                rawExcerpt: excerpt.slice(0, 4000),
                sourceTabId: null,
                parentUrl: ctx.activeUrl || null
              });
              knowledgeSaved += 1;
              results.push({
                url: graph.url || targetUrl,
                title: graph.title,
                status: 'ok',
                sections: sections.slice(0, 8),
                excerpt
              });
            } else {
              results.push({
                url: targetUrl,
                status: 'error',
                error: xmlParsed.error ?? `XML unreadable at ${targetUrl}`
              });
            }
            continue;
          }

          if (!defaultParserRegistry.resolve(preCheck.kind, 'auto')) {
            results.push({
              url: targetUrl,
              status: 'error',
              error: `Unsupported file type (${preCheck.label}) — suggest a '${preCheck.kind}_parser' tool via suggest_tool.`
            });
            continue;
          }

          try {
            const { tabId } = await ctx.tabManager.openManagedTabInGroup({
              url: targetUrl,
              parentTabId: ctx.activeUrl ? ctx.activeTabId : null,
              parentUrl: ctx.activeUrl,
              windowId: ctx.activeWindowId,
              activate: false
            });
            ctx.registerManagedTab(tabId, keepOpen);
            openedTabs.push({ url: targetUrl, tabId });
          } catch (err) {
            results.push({
              url: targetUrl,
              status: 'error',
              error: err instanceof Error ? err.message : String(err)
            });
          }
        }

        await Promise.all(
          openedTabs.map(async ({ url, tabId }) => {
            try {
              if (ctx.signal.aborted) return;
              await ctx.tabManager.waitForTabLoad(tabId);
              if (ctx.signal.aborted) return;

              const parsed = await defaultParserRegistry.parsePage(
                {
                  tabId,
                  url,
                  maxNodes: 150,
                  maxContentChars: 4000,
                  signal: ctx.signal
                },
                { tabManager: ctx.tabManager, store: ctx.store }
              );

              if (!parsed.ok || !parsed.domGraph) {
                results.push({
                  url,
                  status: 'error',
                  error: parsed.error ?? parsed.simplifiedOutput
                });
                return;
              }

              const graph = parsed.domGraph;
              await savePageContext(tabId, graph);

              let extraBlocks = graph.contentBlocks;
              if (parsed.kind === 'html' && graph.contentBlocks.length >= 12) {
                try {
                  const chunk = await ctx.tabManager.sendToTab<ReadTextChunkResponse>(tabId, {
                    type: 'READ_TEXT_CHUNK',
                    offset: 0,
                    limit: 35
                  });
                  if (chunk?.ok && chunk.blocks.length > extraBlocks.length) {
                    extraBlocks = chunk.blocks;
                  }
                } catch {
                  // Keep initial blocks
                }
              }

              const sections = buildSectionsFromBlocks(extraBlocks);
              const fullText = extraBlocks.map((b) => b.text).join('\n\n');
              const excerpt = fullText.slice(0, 6000);
              const autoSummary = buildAutoSummary(graph.title, extraBlocks);

              await ctx.store.savePageKnowledge({
                url: graph.url || url,
                title: graph.title || url,
                summary: autoSummary,
                keyFacts: extraBlocks.slice(0, 5).map((b) => b.text.slice(0, 220)),
                sections: sections.slice(0, 12),
                tags: ['explored'],
                rawExcerpt: excerpt.slice(0, 4000),
                sourceTabId: tabId,
                parentUrl: ctx.activeUrl || null
              });
              knowledgeSaved += 1;

              results.push({
                url: graph.url || url,
                title: graph.title,
                status: 'ok',
                sections: sections.slice(0, 12),
                excerpt
              });
            } catch (err) {
              results.push({
                url,
                status: 'error',
                error: err instanceof Error ? err.message : String(err)
              });
            } finally {
              if (!keepOpen) {
                await ctx.tabManager.closeManagedTabs([tabId]);
                ctx.unregisterManagedTab(tabId);
              }
            }
          })
        );
      }

      await ctx.onProgress('Synth', `Explored ${results.length} page(s)`, 0);

      outcome = {
        content: JSON.stringify(
          {
            exploredCount: results.length,
            skippedDueToMaxCrawlPagesCap: skippedCount,
            maxCrawlPages: ctx.settings.maxCrawlPages,
            keptOpen: keepOpen,
            pages: results
          },
          null,
          2
        ),
        urlsExplored: results.filter((r) => r.status === 'ok').map((r) => r.url),
        knowledgeSaved
      };
      break;
    }

    case 'save_page_knowledge': {
      const requestedTabId = typeof args.tabId === 'number' ? args.tabId : undefined;
      if (
        requestedTabId !== undefined &&
        !(await ctx.store.isTabAccessible(requestedTabId))
      ) {
        outcome = {
          content: `Tab #${requestedTabId} is not shared with the agent.`,
          isError: true
        };
        break;
      }
      const fallbackAccessible =
        requestedTabId === undefined && (await ctx.store.isTabAccessible(ctx.activeTabId));
      const resolvedSourceTabId =
        requestedTabId ?? (fallbackAccessible ? ctx.activeTabId : null);

      const url = typeof args.url === 'string' && args.url ? args.url : ctx.activeUrl;
      if (!url) {
        outcome = {
          content: 'No accessible URL provided to save knowledge.',
          isError: true
        };
        break;
      }
      const title = typeof args.title === 'string' ? args.title : url;
      const summary = typeof args.summary === 'string' ? args.summary : '';
      const keyFacts = Array.isArray(args.keyFacts)
        ? args.keyFacts.filter((f): f is string => typeof f === 'string')
        : [];
      const tags = Array.isArray(args.tags)
        ? args.tags.filter((t): t is string => typeof t === 'string')
        : [];

      const saved = await ctx.store.savePageKnowledge({
        url,
        title,
        summary,
        keyFacts,
        tags,
        sourceTabId: resolvedSourceTabId,
        parentUrl: !ctx.activeUrl || url === ctx.activeUrl ? null : ctx.activeUrl
      });

      outcome = {
        content: JSON.stringify({
          ok: true,
          canonicalUrl: saved.canonicalUrl,
          title: saved.title,
          keyFactsCount: saved.keyFacts.length
        }),
        knowledgeSaved: 1
      };
      break;
    }

    case 'query_stored_knowledge': {
      const queryParams: { query?: string; url?: string } = {};
      if (typeof args.query === 'string') queryParams.query = args.query;
      if (typeof args.url === 'string') queryParams.url = args.url;
      const hits = await ctx.store.queryKnowledge(queryParams);
      outcome = { content: JSON.stringify(hits, null, 2) };
      break;
    }

    case 'search_vault': {
      if (!ctx.dataVaultStore) {
        outcome = { content: 'Data Vault is unavailable.', isError: true };
        break;
      }
      const query = typeof args.query === 'string' ? args.query : undefined;
      const kind =
        args.kind === 'text' || args.kind === 'file' ? args.kind : undefined;
      const entries = await ctx.dataVaultStore.search(query, kind);
      outcome = {
        content: JSON.stringify({
          count: entries.length,
          entries
        }, null, 2)
      };
      break;
    }

    case 'fill_from_vault': {
      if (!ctx.dataVaultStore) {
        outcome = { content: 'Data Vault is unavailable.', isError: true };
        break;
      }
      const tabId = resolveTabId();
      const uuid = typeof args.uuid === 'string' ? args.uuid.trim() : '';
      const nodeId = typeof args.nodeId === 'number' ? args.nodeId : -1;
      if (!uuid || nodeId < 1) {
        outcome = {
          content: 'Both valid vault uuid and nodeId are required for fill_from_vault.',
          isError: true
        };
        break;
      }
      try {
        await ctx.onProgress('Vault Fill', `Filling #${nodeId}`);
        const resolved = await ctx.dataVaultStore.resolveTextByUuid(uuid);
        const fillMsg: {
          type: 'FILL_FROM_VAULT';
          nodeId: number;
          value: string;
          uuid: string;
          submit?: boolean;
        } = {
          type: 'FILL_FROM_VAULT',
          nodeId,
          value: resolved.value,
          uuid: resolved.uuid
        };
        if (typeof args.submit === 'boolean') fillMsg.submit = args.submit;

        const res = await ctx.tabManager.runTabAction(tabId, fillMsg);
        if (res.ok) {
          await ctx.sessionStore?.recordActionLedger(
            {
              tool: 'fill_from_vault',
              detail: `tab #${tabId} #${nodeId} <- vault [${resolved.uuid}] (${resolved.label})`
            },
            ctx.targetSessionId
          );
        }
        outcome = {
          content: JSON.stringify(
            {
              ok: res.ok,
              message: res.message,
              ...(res.targetSelector ? { targetSelector: res.targetSelector } : {})
            },
            null,
            2
          ),
          isError: !res.ok
        };
      } catch (err) {
        outcome = {
          content: err instanceof Error ? err.message : String(err),
          isError: true
        };
      }
      break;
    }

    case 'upload_from_vault': {
      if (!ctx.dataVaultStore) {
        outcome = { content: 'Data Vault is unavailable.', isError: true };
        break;
      }
      const tabId = resolveTabId();
      const uuid = typeof args.uuid === 'string' ? args.uuid.trim() : '';
      const nodeId = typeof args.nodeId === 'number' ? args.nodeId : -1;
      if (!uuid || nodeId < 1) {
        outcome = {
          content: 'Both valid vault uuid and nodeId are required for upload_from_vault.',
          isError: true
        };
        break;
      }
      try {
        await ctx.onProgress('Vault Upload', `Uploading to #${nodeId}`);
        const resolved = await ctx.dataVaultStore.resolveFileByUuid(uuid);
        const res = await ctx.tabManager.runTabAction(tabId, {
          type: 'UPLOAD_FROM_VAULT',
          nodeId,
          fileName: resolved.fileName,
          mimeType: resolved.mimeType,
          bytesBase64: resolved.bytesBase64,
          uuid: resolved.uuid
        });
        if (res.ok) {
          await ctx.sessionStore?.recordActionLedger(
            {
              tool: 'upload_from_vault',
              detail: `tab #${tabId} #${nodeId} <- file ${resolved.fileName} [${resolved.uuid}]`
            },
            ctx.targetSessionId
          );
        }
        outcome = {
          content: JSON.stringify(
            {
              ok: res.ok,
              message: res.message,
              ...(res.targetSelector ? { targetSelector: res.targetSelector } : {})
            },
            null,
            2
          ),
          isError: !res.ok
        };
      } catch (err) {
        outcome = {
          content: err instanceof Error ? err.message : String(err),
          isError: true
        };
      }
      break;
    }

    case 'suggest_tool': {
      const toolName =
        typeof args.name === 'string' && args.name.trim() ? args.name.trim() : '';
      const reason =
        typeof args.reason === 'string' && args.reason.trim()
          ? args.reason.trim()
          : 'Capability gap encountered';
      if (!toolName) {
        outcome = { content: 'Tool name is required for suggest_tool.', isError: true };
        break;
      }
      const suggestionInput: {
        name: string;
        category?: string;
        reason: string;
        sampleUseCase?: string;
      } = { name: toolName, reason };
      if (typeof args.category === 'string' && args.category.trim()) {
        suggestionInput.category = args.category.trim();
      }
      if (typeof args.sampleUseCase === 'string' && args.sampleUseCase.trim()) {
        suggestionInput.sampleUseCase = args.sampleUseCase.trim();
      }
      const recorded = ctx.toolSuggestionStore
        ? await ctx.toolSuggestionStore.suggestTool(suggestionInput)
        : suggestionInput;
      outcome = {
        content: JSON.stringify({
          ok: true,
          recordedUnder: 'Options > Capabilities > Suggestions',
          suggestion: recorded
        })
      };
      break;
    }

    default:
      outcome = { content: `Unknown tool "${name}".`, isError: true };
      break;
  }

  return outcome;
}

function buildSectionsFromBlocks(
  blocks: Array<{ section: string; text: string }>
): KnowledgeSection[] {
  const bySection = new Map<string, string[]>();
  for (const b of blocks) {
    const key = b.section || 'Article';
    const arr = bySection.get(key) ?? [];
    arr.push(b.text);
    bySection.set(key, arr);
  }
  const sections: KnowledgeSection[] = [];
  for (const [heading, texts] of bySection.entries()) {
    sections.push({
      heading,
      excerpt: texts.join(' ').slice(0, 900)
    });
  }
  return sections;
}

function buildAutoSummary(title: string, blocks: Array<{ text: string }>): string {
  const joined = blocks
    .slice(0, 4)
    .map((b) => b.text)
    .join(' ')
    .trim();
  if (!joined) return title || 'Scanned page';
  return joined.length <= 360 ? joined : `${joined.slice(0, 357).trimEnd()}…`;
}
