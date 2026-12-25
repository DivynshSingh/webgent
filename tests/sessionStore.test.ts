import { beforeEach, describe, expect, it, vi } from 'vitest';

const localMemory = new Map<string, unknown>();

vi.mock('webextension-polyfill', () => ({
  default: {
    storage: {
      local: {
        get: vi.fn(async (keys: string | string[]) => {
          if (Array.isArray(keys)) {
            const out: Record<string, unknown> = {};
            for (const k of keys) out[k] = localMemory.get(k);
            return out;
          }
          return { [keys]: localMemory.get(keys) };
        }),
        set: vi.fn(async (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) {
            localMemory.set(k, structuredClone(v));
          }
        }),
        remove: vi.fn(async (keys: string | string[]) => {
          const list = Array.isArray(keys) ? keys : [keys];
          for (const k of list) localMemory.delete(k);
        })
      }
    }
  }
}));

import { SessionStore } from '../src/background/sessions/sessionStore.js';
import { SCHEMA_VERSION } from '../src/shared/types.js';

describe('SessionStore + Streamlined Page Context, Chat Trace & JSON Export', () => {
  beforeEach(() => {
    localMemory.clear();
  });

  it('stores chat messages, simplified pageContexts, and concise user/agent traces without full HTML or graph bloat', async () => {
    const sessionStore = new SessionStore();

    const s1 = await sessionStore.ensureLoaded();
    expect(s1.schemaVersion).toBe(SCHEMA_VERSION);
    expect(s1.traceLog).toHaveLength(0);
    expect(s1.pageContexts).toHaveLength(0);

    await sessionStore.upsertPageContext({
      tabId: 1,
      url: 'https://example.com',
      title: 'Example',
      simplifiedDom: 'PAGE: Example\nDOM_TREE:\n#1 <main>\n  #2 <p> "Hello"'
    });
    // Re-scanning the same page updates in place rather than duplicating tree snapshots
    await sessionStore.upsertPageContext({
      tabId: 1,
      url: 'https://example.com',
      title: 'Example Updated',
      simplifiedDom: 'PAGE: Example Updated\nDOM_TREE:\n#1 <main>\n  #2 <p> "Updated"'
    });

    await sessionStore.appendTrace({
      kind: 'user_message',
      text: 'Summarize this page',
      url: 'https://example.com',
      tabId: 1
    });
    await sessionStore.appendTrace({
      kind: 'agent_action',
      step: 1,
      model: 'subq-savant-1.5',
      startedAt: '12:00:00',
      endedAt: '12:00:02',
      durationMs: 2000,
      latencyMs: 210,
      reasoning: 'Read simplified DOM node #2.',
      output: 'Done.',
      toolCalls: [
        {
          name: 'apply_page_style',
          args: { styleId: 'dark' },
          result: 'Applied page style "dark".',
          startedAt: '12:00:01',
          endedAt: '12:00:02',
          durationMs: 12
        }
      ]
    });

    const s1Updated = await sessionStore.getActiveSession();
    expect(s1Updated.pageContexts).toHaveLength(1);
    expect(s1Updated.pageContexts[0]?.simplifiedDom).toContain('Example Updated');
    expect(s1Updated.pageContexts[0]?.updatedAtTime).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    expect(s1Updated.traceLog).toHaveLength(2);
    expect(s1Updated.traceLog[0]?.kind).toBe('user_message');
    expect(s1Updated.traceLog[0]?.time).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    expect(s1Updated.traceLog[1]?.kind).toBe('agent_action');
    expect(s1Updated.traceLog[1]?.startedAt).toBe('12:00:00');
    expect(s1Updated.traceLog[1]?.endedAt).toBe('12:00:02');
    expect(s1Updated.traceLog[1]?.toolCalls?.[0]?.startedAt).toBe('12:00:01');
    expect(s1Updated.traceLog[1]?.toolCalls?.[0]?.endedAt).toBe('12:00:02');
    expect(s1Updated.traceLog[1]?.reasoning).toBe('Read simplified DOM node #2.');
    expect(s1Updated.traceLog[1]?.toolCalls?.[0]?.name).toBe('apply_page_style');

    // Create a second session without losing first session's trace or page context
    const s2 = await sessionStore.createNewSession('Dark Theme Experiment');
    expect(s2.sessionId).not.toBe(s1.sessionId);
    expect(s2.pageContexts).toHaveLength(0);
    expect(s2.traceLog).toHaveLength(0);
    expect(s2.sharedTabIds).toEqual([]);

    const archive = await sessionStore.exportArchive(s1.sessionId);
    expect(archive.schemaVersion).toBe(SCHEMA_VERSION);
    expect(archive.exportKind).toBe('webgent-session-archive');
    expect(archive.sessions).toHaveLength(1);
    expect(archive.sessions[0]?.pageContexts).toHaveLength(1);
    expect(archive.sessions[0]?.traceLog).toHaveLength(2);

    const fullArchive = await sessionStore.exportArchive();
    expect(fullArchive.sessions).toHaveLength(2);
  });

  it('renames both active and inactive sessions and persists updated titles', async () => {
    const sessionStore = new SessionStore();
    const s1 = await sessionStore.ensureLoaded();
    const s2 = await sessionStore.createNewSession('Initial Two');

    // Rename active session (s2)
    const renamedActive = await sessionStore.renameSession(s2.sessionId, 'Renamed Two');
    expect(renamedActive?.title).toBe('Renamed Two');
    expect((await sessionStore.getActiveSession()).title).toBe('Renamed Two');

    // Rename inactive session (s1)
    const renamedInactive = await sessionStore.renameSession(s1.sessionId, 'Renamed One');
    expect(renamedInactive?.title).toBe('Renamed One');

    // Switch back to s1 and confirm persisted title
    const switched = await sessionStore.switchSession(s1.sessionId);
    expect(switched.title).toBe('Renamed One');
    const list = await sessionStore.listSessions();
    expect(list.sessions.find((s) => s.sessionId === s1.sessionId)?.title).toBe('Renamed One');
    expect(list.sessions.find((s) => s.sessionId === s2.sessionId)?.title).toBe('Renamed Two');
  });
});
