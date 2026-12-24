import { canonicalizeUrl, isScriptableUrl } from '../../shared/browser.js';
import type { ReadTextChunkResponse } from '../../shared/messages.js';
import type {
  AgentSettings,
  CompressedDomGraph,
  KnowledgeSection
} from '../../shared/types.js';
import type { StateGraphStore } from '../graph/stateGraphStore.js';
import type { ToolDefinition } from '../llm/types.js';
import type { SessionStore } from '../sessions/sessionStore.js';
import type { TabManager } from '../tabs/tabManager.js';

export const ADAPTIVE_PLAN_TOOLS: ToolDefinition[] = [
  {
    name: 'update_plan',
    description:
      'Optional: formulate or update a minimal dynamic plan ONLY when the task genuinely requires multiple coordinated steps or exploration. Skip for simple direct answers.',
    parameters: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          description: 'Minimal list of concrete steps needed.',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', description: 'Short 2-5 word step title.' },
              goal: { type: 'string', description: 'What this step accomplishes.' },
              successCriteria: {
                type: 'string',
                description: 'Observable completion criteria.'
              }
            },
            required: ['title', 'goal']
          }
        }
      },
      required: ['steps']
    }
  },
  {
    name: 'decompose_step',
    description:
      'Breaks a stuck or unexpectedly complex step into 2-4 smaller concrete sub-steps and recursively works through them.',
    parameters: {
      type: 'object',
      properties: {
        stepTitle: {
          type: 'string',
          description: 'Optional title of the step being split.'
        },
        reason: {
          type: 'string',
          description: 'Why finer breakdown is needed.'
        },
        substeps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', description: 'Short sub-step title.' },
              goal: { type: 'string', description: 'Concrete sub-goal.' },
              successCriteria: { type: 'string', description: 'Completion condition.' }
            },
            required: ['title', 'goal']
          }
        }
      },
      required: ['reason', 'substeps']
    }
  },
  {
    name: 'use_tool_strategy',
    description:
      'Selects and records an existing Tool-Strategy or learned Skill (a reusable sequence of tools) to follow for this task.',
    parameters: {
      type: 'object',
      properties: {
        strategyId: {
          type: 'string',
          description: 'The ID of the Tool-Strategy or learned Skill to apply.'
        }
      },
      required: ['strategyId']
    }
  },
  {
    name: 'propose_skill',
    description:
      'Drafts a reusable Skill / Tool-Strategy from a sequence of tools you just used so the user can choose to save it as a reusable tool at the end of your message.',
    parameters: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Short 2-4 word skill name (e.g. "Dark Theme Page").'
        },
        description: {
          type: 'string',
          description: 'One-sentence description of what the skill does.'
        },
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              tool: { type: 'string', description: 'Tool name used in the sequence.' },
              purpose: { type: 'string', description: 'What this tool call accomplishes.' }
            },
            required: ['tool', 'purpose']
          }
        }
      },
      required: ['name', 'description', 'steps']
    }
  }
];

export const AGENT_TOOLS: ToolDefinition[] = [
  {
    name: 'get_browser_graph',
    description:
      'Returns the hierarchical browser state graph: all open tabs, active tab, managed Webgent tab group status, recent navigation edges, and stored page knowledge count.',
    parameters: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'scan_page',
    description:
      'Scans the DOM of a tab (defaults to active tab), excluding pixel surfaces like <canvas>, and returns a compressed semantic/interactive DOM subgraph, navigable links index, viewport state, and readable content blocks.',
    parameters: {
      type: 'object',
      properties: {
        tabId: {
          type: 'integer',
          description: 'Optional target tabId. Omit to scan the active tab.'
        }
      }
    }
  },
  {
    name: 'read_page_content',
    description:
      'Reads paginated full text blocks from the scanned tab when a page or blog post has more content beyond the initial scan.',
    parameters: {
      type: 'object',
      properties: {
        tabId: {
          type: 'integer',
          description: 'Optional tabId. Omit for active tab.'
        },
        offset: {
          type: 'integer',
          description: 'Zero-based content block offset (default 0).'
        },
        limit: {
          type: 'integer',
          description: 'Number of blocks to fetch (1-80, default 30).'
        }
      }
    }
  },
  {
    name: 'find_on_page',
    description:
      'Searches DOM text, links, and form fields on a page for a query string, optionally scrolling to and highlighting matches.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Text or keyword to find on the page.'
        },
        highlight: {
          type: 'boolean',
          description: 'Whether to visually highlight and scroll to the first match (default true).'
        },
        tabId: {
          type: 'integer',
          description: 'Optional tabId. Omit for active tab.'
        }
      },
      required: ['query']
    }
  },
  {
    name: 'scroll_page',
    description:
      'Scrolls the page (up, down, top, bottom) or scrolls a specific nodeId into view. Useful for reading below-the-fold or lazy-loaded content.',
    parameters: {
      type: 'object',
      properties: {
        direction: {
          type: 'string',
          enum: ['up', 'down', 'top', 'bottom'],
          description: 'Scroll direction when nodeId is not specified.'
        },
        amount: {
          type: 'integer',
          description: 'Optional pixel scroll distance.'
        },
        nodeId: {
          type: 'integer',
          description: 'Optional DOM nodeId to scroll into view.'
        },
        tabId: {
          type: 'integer',
          description: 'Optional tabId. Omit for active tab.'
        }
      }
    }
  },
  {
    name: 'click_element',
    description:
      'Clicks an interactive DOM element by its nodeId from scan_page (never <canvas>).',
    parameters: {
      type: 'object',
      properties: {
        nodeId: {
          type: 'integer',
          description: 'Target element nodeId.'
        },
        tabId: {
          type: 'integer',
          description: 'Optional tabId. Omit for active tab.'
        }
      },
      required: ['nodeId']
    }
  },
  {
    name: 'edit_element',
    description:
      'Edits text/value in an input, textarea, select, or contenteditable DOM element by nodeId (never <canvas>).',
    parameters: {
      type: 'object',
      properties: {
        nodeId: {
          type: 'integer',
          description: 'Target editable element nodeId.'
        },
        value: {
          type: 'string',
          description: 'Text or option value to enter.'
        },
        submit: {
          type: 'boolean',
          description: 'Whether to press Enter / submit parent form after editing.'
        },
        tabId: {
          type: 'integer',
          description: 'Optional tabId. Omit for active tab.'
        }
      },
      required: ['nodeId', 'value']
    }
  },
  {
    name: 'apply_page_style',
    description:
      'Applies CSS styling to the active page (e.g. dark theme, readability tweaks, hiding elements) or inline style to a specific nodeId. Captures before/after HTML snapshots.',
    parameters: {
      type: 'object',
      properties: {
        css: {
          type: 'string',
          description: 'Full CSS stylesheet rules (when targetNodeId is omitted) or inline CSS declarations (when targetNodeId is set).'
        },
        styleId: {
          type: 'string',
          description: 'Optional style identifier such as "dark-theme".'
        },
        targetNodeId: {
          type: 'integer',
          description: 'Optional specific DOM nodeId to style inline.'
        },
        tabId: {
          type: 'integer',
          description: 'Optional tabId. Omit for active tab.'
        }
      },
      required: ['css']
    }
  },
  {
    name: 'explore_links_in_tab_group',
    description:
      'Opens a list of linked URLs in managed background tabs grouped inside the shared "Webgent" tab group so the user can visually see them, reads each page DOM and text, saves raw page knowledge alongside each state node in the background store, and auto-closes the managed tabs when done (unless keepOpen=true). Ideal for reading multiple linked engineering blogs or documentation pages.',
    parameters: {
      type: 'object',
      properties: {
        urls: {
          type: 'array',
          items: { type: 'string' },
          description: 'List of http/https URLs to open and read.'
        },
        reason: {
          type: 'string',
          description: 'Short explanation of what is being explored (shown in progress status).'
        },
        keepOpen: {
          type: 'boolean',
          description: 'Set true only if user asked to leave opened tabs open; default false closes each managed tab after reading.'
        }
      },
      required: ['urls', 'reason']
    }
  },
  {
    name: 'save_page_knowledge',
    description:
      'Stores synthesized structured page knowledge (summary, keyFacts, tags) securely in the background service worker along the page state node.',
    parameters: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'URL of the page this knowledge describes.'
        },
        title: {
          type: 'string',
          description: 'Page title.'
        },
        summary: {
          type: 'string',
          description: 'Concise, accurate synthesis of the page.'
        },
        keyFacts: {
          type: 'array',
          items: { type: 'string' },
          description: 'Key facts, takeaways, metrics, or answers extracted from the page.'
        },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Topic tags (e.g. ["engineering-blog", "architecture"]).'
        },
        tabId: {
          type: 'integer',
          description: 'Optional originating tabId.'
        }
      },
      required: ['url', 'title', 'summary', 'keyFacts']
    }
  },
  {
    name: 'query_stored_knowledge',
    description:
      'Queries knowledge already stored along state nodes in the background service worker (including pages explored in closed managed tabs).',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Optional search keywords.'
        },
        url: {
          type: 'string',
          description: 'Optional exact URL to look up.'
        }
      }
    }
  }
];

export interface ToolExecutionContext {
  activeTabId: number;
  activeWindowId: number;
  activeUrl: string;
  settings: AgentSettings;
  store: StateGraphStore;
  tabManager: TabManager;
  sessionStore?: SessionStore;
  planNodeId?: string | null;
  signal: AbortSignal;
  onProgress: (phase: string, detail: string, managedCount?: number) => Promise<void>;
  registerManagedTab: (tabId: number) => void;
  unregisterManagedTab: (tabId: number) => void;
}

export interface ToolExecutionOutcome {
  content: string;
  isError?: boolean;
  urlsExplored?: string[];
  knowledgeSaved?: number;
  artifactIds?: string[];
}

export async function executeAgentTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolExecutionContext
): Promise<ToolExecutionOutcome> {
  const resolveTabId = (): number =>
    typeof args.tabId === 'number' && Number.isFinite(args.tabId)
      ? args.tabId
      : ctx.activeTabId;

  const savePageContext = async (tabId: number, graph: CompressedDomGraph) => {
    const simplifiedDom = formatCompressedDomForLLM(graph);
    await ctx.sessionStore?.upsertPageContext({
      tabId,
      url: graph.url,
      title: graph.title,
      simplifiedDom
    });
    return simplifiedDom;
  };

  let outcome: ToolExecutionOutcome;

  switch (name) {
    case 'get_browser_graph': {
      await ctx.tabManager.syncAllTabs();
      const summary = await ctx.store.getCompactGraphSummary();
      outcome = { content: JSON.stringify(summary, null, 2) };
      break;
    }

    case 'scan_page': {
      const tabId = resolveTabId();
      await ctx.onProgress('Scan', `Reading DOM #${tabId}`);
      const { graph } = await ctx.tabManager.scanTabDomWithArtifacts(tabId);
      const simplifiedDom = await savePageContext(tabId, graph);
      outcome = { content: simplifiedDom };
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
        artifactIds?: string[];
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
          try {
            const { tabId } = await ctx.tabManager.openManagedTabInGroup({
              url: targetUrl,
              parentTabId: ctx.activeUrl ? ctx.activeTabId : null,
              parentUrl: ctx.activeUrl,
              windowId: ctx.activeWindowId,
              activate: false
            });
            ctx.registerManagedTab(tabId);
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

              const { graph } =
                await ctx.tabManager.scanTabDomWithArtifacts(tabId, {
                  maxNodes: 150,
                  maxContentChars: 4000,
                  includeHtml: false
                });
              await savePageContext(tabId, graph);

              // Fetch extra blocks if the article is long
              let extraBlocks = graph.contentBlocks;
              if (graph.contentBlocks.length >= 12) {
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

    default:
      outcome = { content: `Unknown tool "${name}".`, isError: true };
      break;
  }

  return outcome;
}

export function formatCompressedDomForLLM(graph: CompressedDomGraph): string {
  const lines: string[] = [];
  lines.push(`PAGE: ${graph.title || '(untitled)'}`);
  lines.push(`URL: ${graph.url}`);
  lines.push(
    `VIEWPORT: ${graph.viewport.width}x${graph.viewport.height}, scroll=${graph.viewport.scrollProgressPct}% (kept=${graph.stats.keptNodes}/${graph.stats.totalElementsScanned}, interactive=${graph.stats.interactiveCount}${graph.stats.truncated ? ', truncated' : ''})`
  );

  const emittedNodeIds = new Set<number>();
  if (graph.nodes.length > 0) {
    lines.push('DOM_TREE:');
    for (const node of graph.nodes.slice(0, 150)) {
      emittedNodeIds.add(node.id);
      const indent = '  '.repeat(Math.min(5, node.depth));
      const attrParts: string[] = [];
      if (node.attrs?.href) attrParts.push(`href="${node.attrs.href}"`);
      if (node.attrs?.type) attrParts.push(`type=${node.attrs.type}`);
      if (node.attrs?.placeholder) attrParts.push(`placeholder="${node.attrs.placeholder}"`);
      if (node.attrs?.ariaLabel) attrParts.push(`aria="${node.attrs.ariaLabel}"`);
      if (node.attrs?.value) attrParts.push(`value="${node.attrs.value}"`);
      if (node.attrs?.editable) attrParts.push('editable');
      if (node.attrs?.disabled) attrParts.push('disabled');

      const attrStr = attrParts.length > 0 ? ` {${attrParts.join(', ')}}` : '';
      const textStr = node.text ? ` "${node.text}"` : '';
      lines.push(
        `${indent}#${node.id} <${node.tag}${node.interactive ? '*' : ''}>${textStr}${attrStr}`
      );
    }
  }

  // Include only content blocks not already represented in DOM_TREE nodes (capped compactly)
  const extraBlocks = graph.contentBlocks
    .filter((b) => !emittedNodeIds.has(b.nodeId))
    .slice(0, 10);
  if (extraBlocks.length > 0) {
    lines.push('CONTENT:');
    let chars = 0;
    for (const block of extraBlocks) {
      const line = `#${block.nodeId} <${block.tag}> ${block.text}`;
      if (chars + line.length > 2000) break;
      lines.push(line);
      chars += line.length;
    }
  }

  return lines.join('\n');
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
