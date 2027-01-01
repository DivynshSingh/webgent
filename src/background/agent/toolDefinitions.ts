import type { ToolFamilyDescriptor } from '../../shared/types.js';
import type { ToolDefinition } from '../llm/types.js';
import { defaultParserRegistry } from './parsers/parserRegistry.js';

/**
 * Adaptive planning & context-management tools allowing the agent to organize
 * segregated steps, decompose stuck subtasks, roll back noisy intermediate turns
 * via `complete_step`, pause cleanly on `ask_user`, and promote learned skills.
 */
export const ADAPTIVE_PLAN_TOOLS: ToolDefinition[] = [
  {
    name: 'update_plan',
    description:
      'Optional: create a minimal list of segregated steps ONLY for multi-step or multi-page tasks where each step produces output consumed by the next. Skip for simple direct answers.',
    parameters: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          description: 'Minimal ordered list of segregated steps.',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', description: 'Short 2-5 word step title.' },
              goal: { type: 'string', description: 'What this step accomplishes.' },
              successCriteria: {
                type: 'string',
                description: 'Observable output/state passed to the next step.'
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
      'Breaks a complex or failing step into 2-4 focused sub-steps so you can resolve them inside a bounded scope before rolling up a clean conclusion.',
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
    name: 'complete_step',
    description:
      'Marks the active plan step or subtask done with a concise factual conclusion and rolls back verbose intermediate DOM scans/retries from working context so the next step starts clean.',
    parameters: {
      type: 'object',
      properties: {
        stepId: {
          type: 'string',
          description: 'Optional step ID; defaults to the active in-progress step.'
        },
        conclusion: {
          type: 'string',
          description: 'Factual findings/state output needed as input for subsequent steps.'
        },
        cleanupTabIds: {
          type: 'array',
          items: { type: 'integer' },
          description: 'Optional managed temporary tabIds to close now that this step is finished.'
        }
      },
      required: ['conclusion']
    }
  },
  {
    name: 'ask_user',
    description:
      'Pauses execution cleanly on the current step when missing required user info, private tab access, or confirmation for an irreversible submit/send action.',
    parameters: {
      type: 'object',
      properties: {
        question: {
          type: 'string',
          description: 'Clear question or action needed from the user before continuing.'
        },
        reason: {
          type: 'string',
          description: 'Why this step cannot be completed autonomously yet.'
        }
      },
      required: ['question', 'reason']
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
  },
  {
    name: 'suggest_tool',
    description:
      'Suggest a missing tool, math utility, or file parser (e.g. calculator, pdf_parser, csv_parser) to show under Options > Capabilities > Suggestions.',
    parameters: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Short tool name identifier (e.g. "calculator", "pdf_parser").'
        },
        category: {
          type: 'string',
          description: 'Category such as "math", "parser", "extraction", or "browser".'
        },
        reason: {
          type: 'string',
          description: 'Concise reason why this capability is needed right now.'
        },
        sampleUseCase: {
          type: 'string',
          description: 'Optional short example of what the suggested tool would do.'
        }
      },
      required: ['name', 'reason']
    }
  }
];

/**
 * Browser DOM, navigation, regex extraction, and persistent page-knowledge tools.
 * Public web/tab creation tools (`open_tab`, `explore_links_in_tab_group`) work
 * even when zero existing user tabs are shared.
 */
export const AGENT_TOOLS: ToolDefinition[] = [
  {
    name: 'get_browser_graph',
    description:
      'Returns the shared tabs, active tab, open managed Webgent tabs, recent edges, and stored knowledge count.',
    parameters: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'open_tab',
    description:
      'Opens a brand-new tab inside the managed Webgent tab group for a URL or web search query, waits for load, scans its WAI-ARIA Accessibility Tree with #nodeIds, and returns tabId + AX_TREE. Works even when 0 user tabs are shared.',
    parameters: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'Target http/https URL to open.'
        },
        query: {
          type: 'string',
          description: 'Web search query (used if url is omitted; opens a Google search tab).'
        },
        keepOpen: {
          type: 'boolean',
          description: 'Keep open during intermediate steps of this task (default true while running; all agent-opened tabs are automatically purged when the task ends).'
        }
      }
    }
  },
  {
    name: 'close_tab',
    description:
      'Closes a tab previously opened by the agent inside the managed Webgent tab group (cannot close private user tabs).',
    parameters: {
      type: 'object',
      properties: {
        tabId: {
          type: 'integer',
          description: 'Managed tabId to close.'
        }
      },
      required: ['tabId']
    }
  },
  {
    name: 'scan_page',
    description:
      'Polymorphic page parser: builds the WAI-ARIA Accessibility Tree (roles, AccName names, states, Shadow DOM & same-origin iframes; excluding <canvas>) or XML/sitemap/RSS documents into #nodeIds; gracefully reports unsupported binary/PDF files without crashing.',
    parameters: {
      type: 'object',
      properties: {
        tabId: {
          type: 'integer',
          description: 'Optional target tabId. Omit for the active shared tab.'
        },
        format: {
          type: 'string',
          enum: ['auto', 'html', 'xml'],
          description: 'Optional parser override (defaults to auto-detect from URL/MIME).'
        }
      }
    }
  },
  {
    name: 'read_page_content',
    description:
      'Reads paginated full text blocks from an already-scanned tab when a page has content beyond the initial DOM scan.',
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
      'Searches accessibility roles, names, descriptions, links, and form fields on a page for a query string, optionally scrolling to and highlighting matches.',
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
    name: 'extract_page_data',
    description:
      'Runs a regex pattern over readable text and/or links of a shared/managed tab (useful for scraping prices, specs, emails, dates, or matching URLs cleanly).',
    parameters: {
      type: 'object',
      properties: {
        pattern: {
          type: 'string',
          description: 'JavaScript regular expression source string (without surrounding slashes).'
        },
        flags: {
          type: 'string',
          description: 'Optional regex flags (e.g. "i" or "gi", default "gi").'
        },
        target: {
          type: 'string',
          enum: ['all', 'text', 'links'],
          description: 'Search across readable text, links, or both (default "all").'
        },
        tabId: {
          type: 'integer',
          description: 'Optional tabId. Omit for active tab.'
        },
        limit: {
          type: 'integer',
          description: 'Maximum matches to return (1-50, default 25).'
        }
      },
      required: ['pattern']
    }
  },
  {
    name: 'scroll_page',
    description:
      'Scrolls the page (up, down, top, bottom) or scrolls a specific nodeId into view for below-the-fold or lazy-loaded content.',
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
      'Clicks an interactive accessibility node by its #nodeId from scan_page (never <canvas>).',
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
      'Edits text/value in an editable accessibility node (textbox, searchbox, combobox, or contenteditable) by #nodeId (never <canvas>).',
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
      'Applies CSS styling to a page (e.g. dark theme, readability tweaks, hiding elements) or inline style to a specific #nodeId.',
    parameters: {
      type: 'object',
      properties: {
        css: {
          type: 'string',
          description: 'CSS stylesheet rules (when targetNodeId is omitted) or inline declarations (when targetNodeId is set).'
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
      'Opens a batch of public http/https URLs in managed Webgent tabs, reads each simplified DOM/excerpt, saves page knowledge to the background store, and auto-closes temporary tabs (unless keepOpen=true). Works even with 0 shared user tabs.',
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
          description: 'Short explanation of what is being explored.'
        },
        keepOpen: {
          type: 'boolean',
          description: 'Set true only if tabs should stay open; default false closes each temporary tab after reading.'
        }
      },
      required: ['urls', 'reason']
    }
  },
  {
    name: 'save_page_knowledge',
    description:
      'Stores synthesized structured page knowledge (summary, keyFacts, tags) in the background service worker along the page node.',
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
          description: 'Topic tags (e.g. ["engineering-blog", "pricing"]).'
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
  },
  {
    name: 'search_vault',
    description:
      'Lists or searches the user\'s private Data Vault by description/tags (e.g., "users name", "users age", "resume link", "resume"). Returns ONLY { uuid, label, desc, kind, tags } — private personal values are never returned to the agent.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Optional search query (omit to list all available vault entries).'
        },
        kind: {
          type: 'string',
          enum: ['text', 'file'],
          description: 'Optional filter for text fields vs file/PDF entries.'
        }
      }
    }
  },
  {
    name: 'fill_from_vault',
    description:
      'Fetches a personal text/link value by uuid internally inside the background worker (toolFetch(uuid)) and fills the target accessibility #nodeId directly without exposing the secret value to the agent.',
    parameters: {
      type: 'object',
      properties: {
        uuid: {
          type: 'string',
          description: 'Vault entry UUID obtained from search_vault.'
        },
        nodeId: {
          type: 'integer',
          description: 'Target editable accessibility nodeId from scan_page.'
        },
        submit: {
          type: 'boolean',
          description: 'Whether to press Enter / submit parent form after filling.'
        },
        tabId: {
          type: 'integer',
          description: 'Optional tabId. Omit for active tab.'
        }
      },
      required: ['uuid', 'nodeId']
    }
  },
  {
    name: 'upload_from_vault',
    description:
      'Fetches a stored file/PDF (such as a resume) or local file reference by uuid inside the background worker and attaches it to a file upload #nodeId without exposing file contents or local paths to the agent.',
    parameters: {
      type: 'object',
      properties: {
        uuid: {
          type: 'string',
          description: 'File vault entry UUID obtained from search_vault.'
        },
        nodeId: {
          type: 'integer',
          description: 'Target file input or upload button #nodeId from scan_page.'
        },
        tabId: {
          type: 'integer',
          description: 'Optional tabId. Omit for active tab.'
        }
      },
      required: ['uuid', 'nodeId']
    }
  }
];

/** Dynamic capability catalog shared with the Options > Capabilities panel. */
export function getToolFamilies(): ToolFamilyDescriptor[] {
  const byName = new Map(
    [...AGENT_TOOLS, ...ADAPTIVE_PLAN_TOOLS].map((t) => [t.name, t])
  );
  const pick = (names: string[]) =>
    names
      .map((n) => byName.get(n))
      .filter((t): t is ToolDefinition => Boolean(t))
      .map((t) => ({ name: t.name, description: t.description }));

  const parserNames = defaultParserRegistry
    .getCapabilities()
    .map((p) => p.name)
    .join(', ');

  return [
    {
      id: 'family:planning',
      name: 'Planning & Adaptation',
      description: 'Segregated planning, recursive breakdown, user blocking, skills & tool suggestions.',
      tools: pick([
        'update_plan',
        'decompose_step',
        'complete_step',
        'ask_user',
        'use_tool_strategy',
        'propose_skill',
        'suggest_tool'
      ])
    },
    {
      id: 'family:parsers',
      name: 'Document Parsers & Search',
      description: `Polymorphic document reading (${parserNames}), regex extraction, and text pagination.`,
      tools: pick(['scan_page', 'read_page_content', 'find_on_page', 'extract_page_data'])
    },
    {
      id: 'family:tabs',
      name: 'Browser & Tab Exploration',
      description: 'State graph inspection, managed Webgent tab creation, batch crawling, and tab cleanup.',
      tools: pick(['get_browser_graph', 'open_tab', 'close_tab', 'explore_links_in_tab_group'])
    },
    {
      id: 'family:dom',
      name: 'Accessibility Node Actions',
      description: 'Element clicks, form editing, viewport scrolling, and scoped CSS injection via #nodeId.',
      tools: pick(['scroll_page', 'click_element', 'edit_element', 'apply_page_style'])
    },
    {
      id: 'family:knowledge',
      name: 'State-Node Knowledge',
      description: 'Persist and retrieve synthesized page summaries along browser state nodes.',
      tools: pick(['save_page_knowledge', 'query_stored_knowledge'])
    },
    {
      id: 'family:vault',
      name: 'Private Data Vault',
      description: 'Searchable personal fields and resume/PDF uploads filled by UUID without exposing PII to the LLM.',
      tools: pick(['search_vault', 'fill_from_vault', 'upload_from_vault'])
    }
  ];
}
