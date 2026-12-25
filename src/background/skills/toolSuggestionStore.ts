import { browser } from '../../shared/browser.js';
import { SCHEMA_VERSION, type ToolSuggestion } from '../../shared/types.js';
import { generateUuid } from '../sessions/sessionStore.js';

const SUGGESTIONS_STORAGE_KEY = 'webgent_tool_suggestions_v1';

/**
 * Persists agent-proposed missing tools/parsers (e.g. `calculator`, `pdf_parser`)
 * for review inside the Options > Capabilities tab.
 */
export class ToolSuggestionStore {
  private suggestions: ToolSuggestion[] | null = null;
  private initPromise: Promise<ToolSuggestion[]> | null = null;

  async ensureLoaded(): Promise<ToolSuggestion[]> {
    if (this.suggestions) return this.suggestions;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        const res = await browser.storage.local.get(SUGGESTIONS_STORAGE_KEY);
        const raw = res[SUGGESTIONS_STORAGE_KEY];
        if (Array.isArray(raw)) {
          this.suggestions = raw as ToolSuggestion[];
          this.initPromise = null;
          return this.suggestions;
        }
      } catch {
        // Ignore transient storage read issues
      }
      this.suggestions = [];
      this.initPromise = null;
      return this.suggestions;
    })();

    return this.initPromise;
  }

  private async persist(): Promise<void> {
    if (!this.suggestions) return;
    try {
      await browser.storage.local.set({
        [SUGGESTIONS_STORAGE_KEY]: structuredClone(this.suggestions)
      });
    } catch {
      // Ignore transient storage write errors
    }
  }

  async listSuggestions(includeDismissed = false): Promise<ToolSuggestion[]> {
    const list = await this.ensureLoaded();
    return structuredClone(
      includeDismissed ? list : list.filter((s) => s.status !== 'dismissed')
    );
  }

  async suggestTool(input: {
    name: string;
    category?: string;
    reason: string;
    sampleUseCase?: string;
  }): Promise<ToolSuggestion> {
    const list = await this.ensureLoaded();
    const cleanedName = input.name.trim() || 'custom_tool';
    const norm = cleanedName.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const now = Date.now();

    const existing = list.find(
      (item) => item.name.toLowerCase().replace(/[^a-z0-9]+/g, '_') === norm
    );
    if (existing) {
      existing.requestCount += 1;
      existing.reason = input.reason.trim() || existing.reason;
      if (input.sampleUseCase?.trim()) {
        existing.sampleUseCase = input.sampleUseCase.trim();
      }
      if (existing.status === 'dismissed') {
        existing.status = 'suggested';
      }
      existing.updatedAt = now;
      await this.persist();
      return structuredClone(existing);
    }

    const created: ToolSuggestion = {
      schemaVersion: SCHEMA_VERSION,
      id: generateUuid(),
      name: cleanedName,
      category: input.category?.trim() || 'general',
      reason: input.reason.trim() || 'Requested by agent during task execution.',
      ...(input.sampleUseCase?.trim()
        ? { sampleUseCase: input.sampleUseCase.trim() }
        : {}),
      status: 'suggested',
      requestCount: 1,
      createdAt: now,
      updatedAt: now
    };
    list.unshift(created);
    await this.persist();
    return structuredClone(created);
  }

  async respond(
    suggestionId: string,
    action: 'approve' | 'dismiss' | 'delete'
  ): Promise<ToolSuggestion[]> {
    const list = await this.ensureLoaded();
    if (action === 'delete') {
      this.suggestions = list.filter((s) => s.id !== suggestionId);
    } else {
      const target = list.find((s) => s.id === suggestionId);
      if (target) {
        target.status = action === 'approve' ? 'approved' : 'dismissed';
        target.updatedAt = Date.now();
      }
    }
    await this.persist();
    return this.listSuggestions(false);
  }
}
