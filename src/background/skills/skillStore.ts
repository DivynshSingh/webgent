import { browser } from '../../shared/browser.js';
import {
  SCHEMA_VERSION,
  type ToolStrategy,
  type ToolStrategyStep
} from '../../shared/types.js';
import { generateUuid } from '../sessions/sessionStore.js';

const SKILLS_STORAGE_KEY = 'webgent_skills_v1';

export const BUILTIN_TOOL_STRATEGIES: ToolStrategy[] = [
  {
    schemaVersion: SCHEMA_VERSION,
    id: 'strategy:crawl-linked-pages',
    name: 'Crawl Linked Pages',
    description: 'Scan current page links, open targets in Webgent tab group, and save knowledge.',
    source: 'builtin',
    status: 'approved',
    toolSequence: [
      { tool: 'scan_page', purpose: 'Extract links index from active page' },
      { tool: 'explore_links_in_tab_group', purpose: 'Open and read linked pages in tab group' },
      { tool: 'save_page_knowledge', purpose: 'Persist synthesized summary along state node' }
    ],
    createdAt: 0,
    updatedAt: 0,
    usageCount: 0
  },
  {
    schemaVersion: SCHEMA_VERSION,
    id: 'strategy:style-and-verify',
    name: 'Style & Verify',
    description: 'Apply CSS transformation to page and rescan to confirm changes.',
    source: 'builtin',
    status: 'approved',
    toolSequence: [
      { tool: 'apply_page_style', purpose: 'Inject scoped CSS rules onto active page' },
      { tool: 'scan_page', purpose: 'Verify updated DOM/styles' }
    ],
    createdAt: 0,
    updatedAt: 0,
    usageCount: 0
  }
];

export class SkillStore {
  private learned: ToolStrategy[] | null = null;
  private initPromise: Promise<ToolStrategy[]> | null = null;

  async ensureLoaded(): Promise<ToolStrategy[]> {
    if (this.learned) return this.learned;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        const res = await browser.storage.local.get(SKILLS_STORAGE_KEY);
        const raw = res[SKILLS_STORAGE_KEY];
        if (Array.isArray(raw)) {
          this.learned = raw as ToolStrategy[];
          this.initPromise = null;
          return this.learned;
        }
      } catch {
        // Ignore storage read errors
      }
      this.learned = [];
      this.initPromise = null;
      return this.learned;
    })();

    return this.initPromise;
  }

  private async persist(): Promise<void> {
    if (!this.learned) return;
    try {
      await browser.storage.local.set({
        [SKILLS_STORAGE_KEY]: structuredClone(this.learned)
      });
    } catch {
      // Ignore transient storage errors
    }
  }

  async getAvailableStrategies(): Promise<ToolStrategy[]> {
    const learned = await this.ensureLoaded();
    return [
      ...BUILTIN_TOOL_STRATEGIES,
      ...learned.filter((s) => s.status === 'approved')
    ];
  }

  async getAllLearnedSkills(): Promise<ToolStrategy[]> {
    const learned = await this.ensureLoaded();
    return structuredClone(learned.filter((s) => s.status !== 'dismissed'));
  }

  async proposeSkill(input: {
    name: string;
    description: string;
    toolSequence: ToolStrategyStep[];
  }): Promise<ToolStrategy> {
    const learned = await this.ensureLoaded();
    const signature = input.toolSequence.map((s) => s.tool).join('>');

    // Reuse existing matching approved/proposed skill rather than duplicating
    const existingBuiltin = BUILTIN_TOOL_STRATEGIES.find(
      (s) => s.toolSequence.map((x) => x.tool).join('>') === signature
    );
    if (existingBuiltin) {
      return existingBuiltin;
    }

    const existing = learned.find(
      (s) =>
        s.status !== 'dismissed' &&
        (s.name.toLowerCase() === input.name.toLowerCase() ||
          s.toolSequence.map((x) => x.tool).join('>') === signature)
    );
    if (existing) {
      return existing;
    }

    const now = Date.now();
    const created: ToolStrategy = {
      schemaVersion: SCHEMA_VERSION,
      id: `skill:${generateUuid()}`,
      name: input.name.trim(),
      description: input.description.trim(),
      source: 'learned',
      status: 'proposed',
      toolSequence: input.toolSequence,
      createdAt: now,
      updatedAt: now,
      usageCount: 0
    };
    learned.unshift(created);
    await this.persist();
    return created;
  }

  async respondToSkillTip(
    skillId: string,
    action: 'accept' | 'dismiss'
  ): Promise<ToolStrategy | null> {
    const learned = await this.ensureLoaded();
    const target = learned.find((s) => s.id === skillId);
    if (!target) return null;
    target.status = action === 'accept' ? 'approved' : 'dismissed';
    target.updatedAt = Date.now();
    await this.persist();
    return structuredClone(target);
  }

  async deleteSkill(skillId: string): Promise<void> {
    const learned = await this.ensureLoaded();
    this.learned = learned.filter((s) => s.id !== skillId);
    await this.persist();
  }

  async incrementUsage(strategyId: string): Promise<ToolStrategy | null> {
    const builtin = BUILTIN_TOOL_STRATEGIES.find((s) => s.id === strategyId);
    if (builtin) {
      builtin.usageCount += 1;
      return builtin;
    }
    const learned = await this.ensureLoaded();
    const target = learned.find((s) => s.id === strategyId);
    if (!target) return null;
    target.usageCount += 1;
    target.updatedAt = Date.now();
    await this.persist();
    return target;
  }
}
