import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const localMemory = new Map<string, unknown>();
  const tabs = new Map<
    number,
    { id: number; windowId: number; url: string; title: string; status: string; active: boolean }
  >();
  return {
    localMemory,
    tabs
  };
});

vi.mock('webextension-polyfill', () => ({
  default: {
    storage: {
      local: {
        get: vi.fn(async (keys: string | string[]) => {
          if (Array.isArray(keys)) {
            const out: Record<string, unknown> = {};
            for (const k of keys) out[k] = mocks.localMemory.get(k);
            return out;
          }
          return { [keys]: mocks.localMemory.get(keys) };
        }),
        set: vi.fn(async (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) {
            mocks.localMemory.set(k, structuredClone(v));
          }
        }),
        remove: vi.fn(async (keys: string | string[]) => {
          const list = Array.isArray(keys) ? keys : [keys];
          for (const k of list) mocks.localMemory.delete(k);
        })
      }
    },
    tabs: {
      query: vi.fn(async () => Array.from(mocks.tabs.values())),
      get: vi.fn(async (id: number) => mocks.tabs.get(id)),
      sendMessage: vi.fn(),
      onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
      onRemoved: { addListener: vi.fn(), removeListener: vi.fn() }
    },
    scripting: { executeScript: vi.fn(async () => []) }
  }
}));

import { AgentCoordinator } from '../src/background/agent/agentLoop.js';
import { StateGraphStore } from '../src/background/graph/stateGraphStore.js';
import type { LLMInferenceClient } from '../src/background/llm/types.js';
import { SessionStore } from '../src/background/sessions/sessionStore.js';
import { saveSettings } from '../src/background/storage/settingsStore.js';
import { TabManager } from '../src/background/tabs/tabManager.js';
import {
  arrayBufferToBase64,
  DataVaultStore,
  normalizeLocalPathToFileUrl
} from '../src/background/vault/dataVaultStore.js';
import {
  executeFillFromVault,
  executeUploadFileFromVault
} from '../src/content/domActions.js';
import { DomSession } from '../src/content/domSerializer.js';

function setupDom(html: string): JSDOM {
  const dom = new JSDOM(html, { url: 'https://jobs.example.com/apply' });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    Node: dom.window.Node,
    Element: dom.window.Element,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
    HTMLSelectElement: dom.window.HTMLSelectElement,
    File: dom.window.File,
    Event: dom.window.Event,
    InputEvent: dom.window.InputEvent,
    KeyboardEvent: dom.window.KeyboardEvent
  });
  dom.window.Element.prototype.scrollIntoView = vi.fn();

  // Lightweight DataTransfer + FileList polyfill for jsdom file assignment testing
  const inputFilesMap = new WeakMap<object, FileList>();
  const nativeFilesDesc = Object.getOwnPropertyDescriptor(
    dom.window.HTMLInputElement.prototype,
    'files'
  );
  Object.defineProperty(dom.window.HTMLInputElement.prototype, 'files', {
    configurable: true,
    get() {
      return (
        inputFilesMap.get(this) ??
        (nativeFilesDesc?.get?.call(this) as FileList | null) ??
        null
      );
    },
    set(val: FileList) {
      inputFilesMap.set(this, val);
    }
  });

  class MockDataTransfer {
    private list: File[] = [];
    items = {
      add: (file: File) => {
        this.list.push(file);
      }
    };
    get files(): FileList {
      const arr = this.list;
      return Object.assign([...arr], {
        item: (idx: number) => arr[idx] ?? null
      }) as unknown as FileList;
    }
  }
  (globalThis as unknown as { DataTransfer: unknown }).DataTransfer = MockDataTransfer;
  (dom.window as unknown as { DataTransfer: unknown }).DataTransfer = MockDataTransfer;

  return dom;
}

describe('Private DataVaultStore & zero-PII form filling/uploading', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    mocks.localMemory.clear();
    mocks.tabs.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('stores text & file entries, searches metadata without oracle leaks, and resolves local paths safely', async () => {
    const vault = new DataVaultStore();

    const nameMeta = await vault.saveTextEntry({
      label: 'Full Name',
      desc: 'Users full legal name for application forms',
      tags: ['name', 'personal'],
      value: 'Alice Confidential'
    });
    const ageMeta = await vault.saveTextEntry({
      label: 'Age',
      desc: 'Users age in years',
      tags: ['age', 'years'],
      value: '29'
    });
    const linkMeta = await vault.saveTextEntry({
      label: 'Resume Link',
      desc: 'Public link to users online portfolio and resume',
      tags: ['resume', 'link', 'url'],
      value: 'https://private-portfolio.example/alice'
    });

    const pdfBytes = new TextEncoder().encode('%PDF-1.4 sample resume').buffer;
    const pdfMeta = await vault.saveFileEntry({
      label: 'Resume PDF',
      desc: 'Users PDF resume document',
      tags: ['resume', 'pdf', 'cv'],
      fileName: 'alice-resume.pdf',
      mimeType: 'application/pdf',
      fileSize: pdfBytes.byteLength,
      bytesBase64: arrayBufferToBase64(pdfBytes)
    });

    // Listing all entries reveals descriptors + UUIDs ONLY — never values
    const allHits = await vault.search();
    expect(allHits).toHaveLength(4);
    for (const hit of allHits) {
      expect(hit).not.toHaveProperty('value');
      expect(hit).not.toHaveProperty('localPath');
    }
    const nonUuidText = JSON.stringify(allHits.map(({ uuid: _u, ...rest }) => rest));
    expect(nonUuidText).not.toContain('Alice Confidential');
    expect(nonUuidText).not.toContain('private-portfolio');
    expect(nonUuidText).not.toContain('29');

    // Natural search queries work
    const nameSearch = await vault.search('users name');
    expect(nameSearch[0]?.uuid).toBe(nameMeta.uuid);

    const ageSearch = await vault.search('users age');
    expect(ageSearch[0]?.uuid).toBe(ageMeta.uuid);

    const linkSearch = await vault.search('resume link');
    expect(linkSearch[0]?.uuid).toBe(linkMeta.uuid);

    const fileSearch = await vault.search('resume', 'file');
    expect(fileSearch[0]?.uuid).toBe(pdfMeta.uuid);

    // Value-oracle defense: searching by the secret value itself returns nothing
    expect(await vault.search('Confidential')).toHaveLength(0);

    // Background toolFetch(uuid) resolves exact values
    expect((await vault.resolveTextByUuid(nameMeta.uuid)).value).toBe('Alice Confidential');
    const resolvedFile = await vault.resolveFileByUuid(pdfMeta.uuid);
    expect(resolvedFile.fileName).toBe('alice-resume.pdf');
    expect(resolvedFile.mimeType).toBe('application/pdf');
    expect(resolvedFile.bytesBase64).toBe(arrayBufferToBase64(pdfBytes));

    // Local file path normalization & fetch fallback
    expect(normalizeLocalPathToFileUrl('/home/alice/Documents/cv.pdf')).toBe(
      'file:///home/alice/Documents/cv.pdf'
    );
    expect(normalizeLocalPathToFileUrl('C:\\Users\\alice\\cv.pdf')).toBe(
      'file:///C:/Users/alice/cv.pdf'
    );

    const localOnly = await vault.saveFileEntry({
      label: 'Local CV',
      desc: 'Resume stored at local path',
      tags: ['resume', 'local'],
      localPath: '/home/alice/Documents/local-cv.pdf'
    });

    globalThis.fetch = vi.fn(
      async () => new Response(new Uint8Array([37, 80, 68, 70]), { status: 200 })
    ) as unknown as typeof fetch;

    const fetchedFromPath = await vault.resolveFileByUuid(localOnly.uuid);
    expect(fetchedFromPath.fileName).toBe('local-cv.pdf');
    expect(globalThis.fetch).toHaveBeenCalledWith('file:///home/alice/Documents/local-cv.pdf');

    // When browser blocks file:// access, error stays privacy-preserving (does not leak localPath)
    globalThis.fetch = vi.fn(async () => {
      throw new Error('Failed to fetch');
    }) as unknown as typeof fetch;
    await expect(vault.resolveFileByUuid(localOnly.uuid)).rejects.toThrow(
      /Allow access to file URLs/
    );
    await expect(vault.resolveFileByUuid(localOnly.uuid)).rejects.not.toThrow(
      /\/home\/alice/
    );
  });

  it('fills inputs & attaches PDF files to hidden/labeled inputs and redacts vault-filled values on re-scan', () => {
    const dom = setupDom(`
      <html>
        <body>
          <form>
            <label for="applicant-name">Full Name</label>
            <input id="applicant-name" type="text" />

            <div class="upload-wrap">
              <button type="button" id="upload-btn">Upload Resume</button>
              <input id="resume-file" type="file" accept=".pdf" style="display:none" />
            </div>
          </form>
        </body>
      </html>
    `);

    const session = new DomSession();
    const initialGraph = session.scan();

    const nameNode = initialGraph.nodes.find(
      (n) => n.role === 'textbox' && n.text === 'Full Name'
    );
    expect(nameNode).toBeDefined();

    // Hidden <input type="file"> remains discoverable in AX_TREE and upload-btn wrapper also works
    const fileInputNode = initialGraph.nodes.find((n) => n.attrs?.type === 'file');
    expect(fileInputNode).toBeDefined();
    const uploadBtnNode = initialGraph.nodes.find(
      (n) => n.role === 'button' && n.text === 'Upload Resume'
    );
    expect(uploadBtnNode).toBeDefined();

    const fillRes = executeFillFromVault(session, {
      nodeId: nameNode!.id,
      value: 'Alice Confidential',
      uuid: 'uuid-name-1'
    });
    expect(fillRes.ok).toBe(true);
    expect(fillRes.message).not.toContain('Alice Confidential');
    expect(fillRes.afterHtml).toBeUndefined();
    expect(
      (dom.window.document.getElementById('applicant-name') as HTMLInputElement).value
    ).toBe('Alice Confidential');

    const pdfB64 = arrayBufferToBase64(new TextEncoder().encode('%PDF-1.4 resume').buffer);
    const uploadRes = executeUploadFileFromVault(session, {
      nodeId: uploadBtnNode!.id,
      fileName: 'alice-resume.pdf',
      mimeType: 'application/pdf',
      bytesBase64: pdfB64,
      uuid: 'uuid-pdf-1'
    });
    expect(uploadRes.ok).toBe(true);
    const fileEl = dom.window.document.getElementById('resume-file') as HTMLInputElement;
    expect(fileEl.files).toHaveLength(1);
    expect(fileEl.files?.[0]?.name).toBe('alice-resume.pdf');

    // Re-scanning the page redacts vault-filled values so the LLM can never read them back
    const rescan = session.scan();
    const rescannedName = rescan.nodes.find(
      (n) => n.role === 'textbox' && n.text === 'Full Name'
    );
    expect(rescannedName?.attrs?.value).toBe('[VAULT_FILLED]');
    const rescannedFile = rescan.nodes.find((n) => n.attrs?.type === 'file');
    expect(rescannedFile?.attrs?.value).toBe('[VAULT_FILLED]');
  });

  it('lets AgentCoordinator search vault, fill & upload by UUID while never exposing secret values to LLM or logs', async () => {
    await saveSettings({
      provider: 'subq-savant',
      invokeUrl: 'https://api.subq.ai/v1/chat/completions',
      model: 'subq-savant-1.5',
      apiKey: 'test-key',
      maxSteps: 6,
      maxCrawlPages: 5
    });

    const dom = setupDom(`
      <html>
        <head><title>Job Application</title></head>
        <body>
          <main>
            <label for="f-name">Name</label>
            <input id="f-name" type="text" />
            <label for="f-cv">Resume PDF</label>
            <input id="f-cv" type="file" accept=".pdf" />
          </main>
        </body>
      </html>
    `);

    const session = new DomSession();
    const vault = new DataVaultStore();
    const nameEntry = await vault.saveTextEntry({
      label: 'User Name',
      desc: 'Users full name',
      tags: ['name'],
      value: 'TopSecretPerson99'
    });
    const cvBytes = new TextEncoder().encode('%PDF-1.4 secret-resume-body').buffer;
    const cvEntry = await vault.saveFileEntry({
      label: 'Resume PDF',
      desc: 'Users PDF resume',
      tags: ['resume', 'pdf'],
      fileName: 'secret-cv.pdf',
      mimeType: 'application/pdf',
      bytesBase64: arrayBufferToBase64(cvBytes)
    });

    mocks.tabs.set(1, {
      id: 1,
      windowId: 1,
      url: 'https://jobs.example.com/apply',
      title: 'Job Application',
      status: 'complete',
      active: true
    });

    const polyfillMock = await import('webextension-polyfill');
    vi.mocked(polyfillMock.default.tabs.sendMessage).mockImplementation(
      async (_tabId: number, rawMsg: unknown) => {
        const msg = rawMsg as { type: string; [key: string]: unknown };
        if (msg.type === 'PING') return { ok: true };
        if (msg.type === 'SCAN_DOM') {
          return { ok: true, graph: session.scan() };
        }
        if (msg.type === 'FILL_FROM_VAULT') {
          return executeFillFromVault(session, {
            nodeId: msg.nodeId as number,
            value: msg.value as string,
            uuid: msg.uuid as string
          });
        }
        if (msg.type === 'UPLOAD_FROM_VAULT') {
          return executeUploadFileFromVault(session, {
            nodeId: msg.nodeId as number,
            fileName: msg.fileName as string,
            mimeType: msg.mimeType as string,
            bytesBase64: msg.bytesBase64 as string,
            uuid: msg.uuid as string
          });
        }
        return { ok: true };
      }
    );

    const store = new StateGraphStore();
    const sessionStore = new SessionStore();
    await sessionStore.ensureLoaded();
    const tabManager = new TabManager(store, sessionStore);
    await tabManager.setTabShared(1, true);

    const seenLlmPrompts: string[] = [];
    let turn = 0;
    const fakeLlm: LLMInferenceClient = {
      async infer(req) {
        seenLlmPrompts.push(JSON.stringify(req.messages));
        turn += 1;
        if (turn === 1) {
          return {
            text: '',
            toolCalls: [{ id: 'tc-1', name: 'search_vault', args: {} }]
          };
        }
        if (turn === 2) {
          const scanned = session.scan();
          const nameNode = scanned.nodes.find(
            (n) => n.role === 'textbox' && n.text === 'Name'
          );
          const fileNode = scanned.nodes.find((n) => n.attrs?.type === 'file');
          return {
            text: '',
            toolCalls: [
              {
                id: 'tc-2',
                name: 'fill_from_vault',
                args: { uuid: nameEntry.uuid, nodeId: nameNode!.id }
              },
              {
                id: 'tc-3',
                name: 'upload_from_vault',
                args: { uuid: cvEntry.uuid, nodeId: fileNode!.id }
              }
            ]
          };
        }
        return {
          text: 'Filled your name and uploaded your resume PDF from the private Data Vault.',
          toolCalls: []
        };
      }
    };

    const coordinator = new AgentCoordinator(
      store,
      tabManager,
      fakeLlm,
      sessionStore,
      undefined,
      undefined,
      vault
    );

    await coordinator.runTask('Fill my name and upload my resume from the vault', {
      id: 1,
      windowId: 1,
      url: 'https://jobs.example.com/apply'
    });

    await vi.waitFor(async () => {
      const snap = await coordinator.getUiSnapshot('https://jobs.example.com/apply', 1);
      expect(snap.runState.running).toBe(false);
      expect(snap.messages.some((m) => m.role === 'assistant')).toBe(true);
    });

    const finalSnap = await coordinator.getUiSnapshot('https://jobs.example.com/apply', 1);
    const assistantMsg = finalSnap.messages.filter((m) => m.role === 'assistant').pop();
    expect(assistantMsg?.text).toBe(
      'Filled your name and uploaded your resume PDF from the private Data Vault.'
    );
    expect(seenLlmPrompts[2]).toContain('Filled <input>');
    expect(seenLlmPrompts[2]).toContain('secret-cv.pdf');
    expect(seenLlmPrompts[2]).not.toContain('"isError":true');

    expect((dom.window.document.getElementById('f-name') as HTMLInputElement).value).toBe(
      'TopSecretPerson99'
    );
    expect(
      (dom.window.document.getElementById('f-cv') as HTMLInputElement).files?.[0]?.name
    ).toBe('secret-cv.pdf');

    // Verify secret value NEVER touched LLM prompts or saved session trace logs
    expect(seenLlmPrompts.join(' ')).not.toContain('TopSecretPerson99');
    const archive = await sessionStore.exportArchive();
    expect(JSON.stringify(archive)).not.toContain('TopSecretPerson99');
  });
});
