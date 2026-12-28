// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function setReactInputValue(input: HTMLInputElement, value: string): void {
  const proto = window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

function setReactTextareaValue(el: HTMLTextAreaElement, value: string): void {
  const proto = window.HTMLTextAreaElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new window.Event('input', { bubbles: true }));
}

const sendMessageMock = vi.hoisted(() =>
  vi.fn(async (msg: { type: string; tabId?: number; shared?: boolean }) => {
    if (msg.type === 'GET_TAB_SHARING') {
      return {
        ok: true,
        tabs: [
          {
            tabId: 1,
            windowId: 1,
            title: 'Public Docs',
            url: 'https://docs.example.com',
            active: true,
            isManaged: false,
            shared: true
          },
          {
            tabId: 2,
            windowId: 1,
            title: 'Private Mail',
            url: 'https://mail.example.com',
            active: false,
            isManaged: false,
            shared: false
          }
        ]
      };
    }
    if (msg.type === 'SET_TAB_SHARED') {
      return {
        ok: true,
        tabs: [
          {
            tabId: 1,
            windowId: 1,
            title: 'Public Docs',
            url: 'https://docs.example.com',
            active: true,
            isManaged: false,
            shared: msg.tabId === 1 ? Boolean(msg.shared) : true
          },
          {
            tabId: 2,
            windowId: 1,
            title: 'Private Mail',
            url: 'https://mail.example.com',
            active: false,
            isManaged: false,
            shared: msg.tabId === 2 ? Boolean(msg.shared) : false
          }
        ]
      };
    }
    return null;
  })
);

vi.mock('webextension-polyfill', () => ({
  default: {
    runtime: { sendMessage: sendMessageMock },
    storage: { local: { get: vi.fn(), set: vi.fn() } }
  }
}));

import { CrtScreenEngine } from '../src/content/crtTv.js';
import { WEBGENT_ROOT_ATTR } from '../src/content/domSerializer.js';
import { WebgentCardUI } from '../src/content/uiCard.js';
import type { UiSnapshot } from '../src/shared/types.js';

function makeSnapshot(overrides: Partial<UiSnapshot['settings']> = {}): UiSnapshot {
  return {
    settings: {
      configured: true,
      provider: 'nvidia-nim',
      model: 'thinkingmachines/inkling-2-mini',
      maxSteps: 8,
      maxCrawlPages: 10,
      hoverExpand: false,
      crtSize: 72,
      showSteps: true,
      ...overrides
    },
    runState: {
      runId: null,
      running: false,
      phase: 'Idle',
      detail: 'Ready',
      step: 0,
      maxSteps: 8,
      activeManagedTabs: 0,
      liveSteps: [],
      startedAt: null,
      updatedAt: Date.now()
    },
    activeSessionId: 'session-1',
    activeSessionTitle: 'Session 1',
    sessions: [
      {
        schemaVersion: '1.0.0',
        sessionId: 'session-1',
        title: 'Session 1',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        messageCount: 0,
        pageContextCount: 1,
        traceCount: 1
      }
    ],
    planTree: [],
    messages: [],
    currentPageKnowledgeCount: 0,
    totalKnowledgeCount: 0,
    openTabCount: 1
  };
}

describe('WebgentCardUI + CrtTvWidget', () => {
  let capturedShadow: ShadowRoot | null = null;
  let origAttachShadow: typeof HTMLElement.prototype.attachShadow;
  let activeUis: WebgentCardUI[] = [];

  const mountCard = (snapshot?: UiSnapshot, expand = false): WebgentCardUI => {
    let instance!: WebgentCardUI;
    act(() => {
      instance = new WebgentCardUI();
      activeUis.push(instance);
      if (snapshot) instance.updateSnapshot(snapshot);
      if (expand) instance.setExpanded(true, false);
    });
    return instance;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    activeUis = [];
    document.body.innerHTML = '<input id="site-input" type="text" />';

    capturedShadow = null;
    origAttachShadow = HTMLElement.prototype.attachShadow;
    HTMLElement.prototype.attachShadow = function (init: ShadowRootInit) {
      const root = origAttachShadow.call(this, init);
      if (this.getAttribute(WEBGENT_ROOT_ATTR) === 'true') {
        capturedShadow = root;
      }
      return root;
    };

    // Suppress jsdom's unimplemented getContext stderr noise in non-canvas DOM tests
    HTMLCanvasElement.prototype.getContext = vi.fn(
      () => null
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  });

  afterEach(() => {
    act(() => {
      for (const ui of activeUis) {
        ui.destroy();
      }
      activeUis = [];
    });
    HTMLElement.prototype.attachShadow = origAttachShadow;
    document.documentElement.innerHTML = '<head></head><body></body>';
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('starts collapsed in bottom-right corner with CRT TV antennas, rim, bulge dome, and vintage controls', () => {
    mountCard(makeSnapshot({ crtSize: 96 }));

    expect(capturedShadow).not.toBeNull();
    const anchor = capturedShadow!.querySelector('.wg-anchor') as HTMLDivElement;
    const tv = capturedShadow!.querySelector('.wg-tv-btn') as HTMLButtonElement;
    const card = capturedShadow!.querySelector('.wg-card') as HTMLDivElement;

    expect(anchor.style.right).toBe('20px');
    expect(anchor.style.bottom).toBe('20px');
    expect(tv.style.display).toBe('inline-flex');
    expect(card.style.display).toBe('none');
    expect(tv.style.getPropertyValue('--wg-tv-w')).toBe('96px');

    expect(capturedShadow!.querySelectorAll('.wg-tv-rod')).toHaveLength(2);
    expect(capturedShadow!.querySelector('.wg-tv-dome')).not.toBeNull();
    expect(capturedShadow!.querySelectorAll('.wg-tv-dial')).toHaveLength(2);
    expect(capturedShadow!.querySelectorAll('.wg-tv-pbtn')).toHaveLength(3);
  });

  it('opens on Shift+W when not typing inside a webpage input', () => {
    mountCard();
    const tv = capturedShadow!.querySelector('.wg-tv-btn') as HTMLButtonElement;
    const card = capturedShadow!.querySelector('.wg-card') as HTMLDivElement;

    // Typing Shift+W inside webpage input should NOT open card
    const siteInput = document.getElementById('site-input') as HTMLInputElement;
    siteInput.focus();
    act(() => {
      window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'W', shiftKey: true }));
    });
    expect(card.style.display).toBe('none');

    // Pressing Shift+W on page body opens card
    siteInput.blur();
    (document.body as HTMLElement).focus();
    act(() => {
      window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'W', shiftKey: true }));
    });
    expect(card.style.display).toBe('flex');
    expect(tv.style.display).toBe('none');
  });

  it('supports hoverExpand setting and auto-collapses when cursor leaves card', () => {
    const ui = mountCard();
    const tv = capturedShadow!.querySelector('.wg-tv-btn') as HTMLButtonElement;
    const card = capturedShadow!.querySelector('.wg-card') as HTMLDivElement;

    // Hover disabled by default
    act(() => {
      ui.updateSnapshot(makeSnapshot({ hoverExpand: false }));
      tv.dispatchEvent(new window.MouseEvent('mouseenter'));
      vi.advanceTimersByTime(300);
    });
    expect(card.style.display).toBe('none');

    // Enable hoverExpand
    act(() => {
      ui.updateSnapshot(makeSnapshot({ hoverExpand: true }));
      tv.dispatchEvent(new window.MouseEvent('mouseenter'));
      vi.advanceTimersByTime(150);
    });
    expect(card.style.display).toBe('flex');

    // Cursor moves out -> collapses automatically
    act(() => {
      card.dispatchEvent(new window.MouseEvent('mouseleave'));
      vi.advanceTimersByTime(250);
    });
    expect(card.style.display).toBe('none');
    expect(tv.style.display).toBe('inline-flex');
  });

  it('cycles CRT screen through jumping static -> right/left color glitch -> AI smile -> static', () => {
    const mockCtx = {
      createImageData: vi.fn((w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4)
      })),
      putImageData: vi.fn(),
      fillRect: vi.fn(),
      createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      arc: vi.fn(),
      roundRect: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'round',
      lineJoin: 'round',
      shadowColor: '',
      shadowBlur: 0
    };
    window.HTMLCanvasElement.prototype.getContext = vi.fn(
      () => mockCtx
    ) as unknown as typeof window.HTMLCanvasElement.prototype.getContext;

    const canvas = document.createElement('canvas');
    const tv = new CrtScreenEngine(canvas);
    const t0 = performance.now();

    expect(tv.screenMode).toBe('static');
    tv.stepAndDraw(t0 + 100);
    expect(tv.screenMode).toBe('static');

    // Trigger random 10-15s color glitch
    tv.stepAndDraw(t0 + 16000);
    expect(tv.screenMode).toBe('glitch');

    // Right translation phase (0..380ms)
    tv.stepAndDraw(t0 + 16200);
    expect(canvas.style.transform).toContain('translateX(');
    const rightMatch = /translateX\((-?\d+)px\)/.exec(canvas.style.transform);
    expect(Number(rightMatch?.[1])).toBeGreaterThan(0);

    // Left translation phase (380..760ms)
    tv.stepAndDraw(t0 + 16700);
    const leftMatch = /translateX\((-?\d+)px\)/.exec(canvas.style.transform);
    expect(Number(leftMatch?.[1])).toBeLessThan(0);

    // Transitions into AI smile screen after glitch finishes
    tv.stepAndDraw(t0 + 16800);
    expect(tv.screenMode).toBe('smile');
    expect(mockCtx.arc).toHaveBeenCalled();

    // Returns to static after smile emote duration
    tv.stepAndDraw(t0 + 25000);
    expect(tv.screenMode).toBe('static');
  });

  it('supports resizing, hamburger side panel with session histories, and in-card tab sharing settings', async () => {
    const ui = mountCard(makeSnapshot(), true);

    const card = capturedShadow!.querySelector('.wg-card') as HTMLDivElement;
    expect(capturedShadow!.querySelectorAll('.wg-rz')).toHaveLength(8);

    act(() => {
      ui.applyStoredSize(480, 610);
    });
    expect(card.style.width).toBe('480px');
    expect(card.style.height).toBe('610px');

    const hamburger = capturedShadow!.querySelector('.wg-brand .wg-icon-btn') as HTMLButtonElement;
    const sidePanel = capturedShadow!.querySelector('.wg-side-panel') as HTMLElement;
    expect(sidePanel.classList.contains('hidden')).toBe(true);

    act(() => {
      hamburger.click();
    });
    expect(sidePanel.classList.contains('hidden')).toBe(false);
    expect(sidePanel.textContent).toContain('Session 1');

    const settingsBtn = Array.from(
      sidePanel.querySelectorAll('.wg-side-nav-btn')
    ).find((el) => el.textContent === 'Settings') as HTMLButtonElement;
    expect(settingsBtn).toBeDefined();

    await act(async () => {
      settingsBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    const tabView = capturedShadow!.querySelector('.wg-tab-view') as HTMLDivElement;
    expect(tabView.classList.contains('hidden')).toBe(false);
    expect(tabView.textContent).toContain('Public Docs');
    expect(tabView.textContent).toContain('Private Mail');

    const toggleBtn = capturedShadow!.querySelector('.wg-share-toggle') as HTMLButtonElement;
    await act(async () => {
      toggleBtn.click();
      await Promise.resolve();
    });
    expect(sendMessageMock).toHaveBeenCalledWith({
      type: 'SET_TAB_SHARED',
      tabId: 1,
      shared: false
    });
  });

  it('renders collapsible Steps and distinct Agent Tip skill promotion box', async () => {
    const snap = makeSnapshot();
    snap.messages = [
      {
        id: 'm-1',
        role: 'assistant',
        text: 'Applied dark theme and saved notes.',
        timestamp: Date.now(),
        steps: [
          {
            index: 1,
            kind: 'tool',
            toolName: 'apply_page_style',
            title: 'apply_page_style',
            detail: 'styleId="dark-theme"',
            status: 'completed',
            durationMs: 12
          }
        ],
        tip: {
          kind: 'promote_skill',
          skillId: 'skill:abc',
          name: 'Dark Theme Page',
          description: 'Applies dark theme CSS',
          toolSequence: [
            { tool: 'apply_page_style', purpose: 'Inject dark CSS' },
            { tool: 'scan_page', purpose: 'Verify styles' }
          ],
          promptText: 'Save "Dark Theme Page" as a reusable skill?',
          status: 'pending'
        }
      }
    ];
    mountCard(snap, true);

    const stepsToggle = capturedShadow!.querySelector('.wg-steps-toggle') as HTMLButtonElement;
    const stepsList = capturedShadow!.querySelector('.wg-steps-list') as HTMLDivElement;
    expect(stepsToggle.textContent).toContain('Steps (1)');
    expect(stepsList.classList.contains('hidden')).toBe(false);

    act(() => {
      stepsToggle.click();
    });
    expect(stepsList.classList.contains('hidden')).toBe(true);

    const tipBox = capturedShadow!.querySelector('.wg-agent-tip') as HTMLDivElement;
    expect(tipBox.textContent).toContain('Agent Tip // Skill');
    expect(tipBox.textContent).toContain('apply_page_style → scan_page');

    const saveBtn = Array.from(tipBox.querySelectorAll('button')).find(
      (b) => b.textContent === 'Save Skill'
    ) as HTMLButtonElement;
    await act(async () => {
      saveBtn.click();
      await Promise.resolve();
    });
    expect(sendMessageMock).toHaveBeenCalledWith({
      type: 'RESPOND_SKILL_TIP',
      messageId: 'm-1',
      skillId: 'skill:abc',
      action: 'accept'
    });
  });

  it('optimistically moves clicked tab between Shared and Muted with clockwise .syncing glow until SET_TAB_SHARED resolves', async () => {
    const origImpl = sendMessageMock.getMockImplementation();
    type TogglePayload = {
      ok: boolean;
      supportsTabGroups?: boolean;
      tabs: Array<{
        tabId: number;
        windowId: number;
        title: string;
        url: string;
        active: boolean;
        isManaged: boolean;
        shared: boolean;
      }>;
    } | null;
    let resolveToggle!: (v: TogglePayload) => void;
    let rejectToggle!: (err: unknown) => void;
    let callCount = 0;

    try {
      sendMessageMock.mockImplementation((msg: { type: string }) => {
        if (msg.type === 'GET_TAB_SHARING') {
          return Promise.resolve({
            ok: true,
            tabs: [
              {
                tabId: 1,
                windowId: 1,
                title: 'Tab Alpha',
                url: 'https://alpha.test',
                active: true,
                isManaged: false,
                shared: true
              },
              {
                tabId: 2,
                windowId: 1,
                title: 'Tab Beta',
                url: 'https://beta.test',
                active: false,
                isManaged: false,
                shared: false
              }
            ]
          });
        }
        if (msg.type === 'SET_TAB_SHARED') {
          callCount += 1;
          return new Promise<TogglePayload>((resolve, reject) => {
            resolveToggle = resolve;
            rejectToggle = reject;
          });
        }
        return Promise.resolve(null);
      });

      mountCard(makeSnapshot(), true);

      act(() => {
        (capturedShadow!.querySelector('.wg-brand .wg-icon-btn') as HTMLButtonElement).click();
      });
      const settingsNavBtn = Array.from(
        capturedShadow!.querySelectorAll('.wg-side-nav-btn')
      ).find((el) => el.textContent === 'Settings') as HTMLButtonElement;

      await act(async () => {
        settingsNavBtn.click();
        await Promise.resolve();
        await Promise.resolve();
      });

      const sectionsBefore = Array.from(capturedShadow!.querySelectorAll('.wg-tab-sec-title'));
      expect(sectionsBefore.map((s) => s.textContent)).toEqual([
        'Shared with agent (1)',
        'Not shared (1)'
      ]);

      // Click Shared -> Muted on Tab #1: must move IMMEDIATELY with clockwise syncing glow
      const tab1Toggle = capturedShadow!.querySelector(
        '.wg-tab-item[data-tab-id="1"] .wg-share-toggle'
      ) as HTMLButtonElement;
      act(() => {
        tab1Toggle.click();
      });

      const sectionsOptimistic = Array.from(
        capturedShadow!.querySelectorAll('.wg-tab-sec-title')
      );
      expect(sectionsOptimistic.map((s) => s.textContent)).toEqual([
        'Shared with agent (0)',
        'Not shared (2)'
      ]);

      const tab1WrapDuringSync = capturedShadow!.querySelector(
        '.wg-tab-item[data-tab-id="1"] .wg-share-toggle-wrap'
      ) as HTMLSpanElement;
      const tab1BtnDuringSync = capturedShadow!.querySelector(
        '.wg-tab-item[data-tab-id="1"] .wg-share-toggle'
      ) as HTMLButtonElement;
      expect(tab1WrapDuringSync.classList.contains('syncing')).toBe(true);
      expect(tab1WrapDuringSync.classList.contains('is-muted')).toBe(true);
      expect(tab1BtnDuringSync.classList.contains('syncing')).toBe(true);
      expect(tab1BtnDuringSync.textContent).toBe('Muted');
      expect(tab1BtnDuringSync.getAttribute('aria-busy')).toBe('true');

      // Background confirms success -> glow stops, Tab #1 remains in Not shared
      await act(async () => {
        resolveToggle({
          ok: true,
          tabs: [
            {
              tabId: 1,
              windowId: 1,
              title: 'Tab Alpha',
              url: 'https://alpha.test',
              active: true,
              isManaged: false,
              shared: false
            },
            {
              tabId: 2,
              windowId: 1,
              title: 'Tab Beta',
              url: 'https://beta.test',
              active: false,
              isManaged: false,
              shared: false
            }
          ]
        });
        await Promise.resolve();
        await Promise.resolve();
      });

      const tab1WrapDone = capturedShadow!.querySelector(
        '.wg-tab-item[data-tab-id="1"] .wg-share-toggle-wrap'
      ) as HTMLSpanElement;
      expect(tab1WrapDone.classList.contains('syncing')).toBe(false);

      // Click Muted -> Shared on Tab #2, then fail background call -> rolls back to Muted
      const tab2Toggle = capturedShadow!.querySelector(
        '.wg-tab-item[data-tab-id="2"] .wg-share-toggle'
      ) as HTMLButtonElement;
      act(() => {
        tab2Toggle.click();
      });
      expect(callCount).toBe(2);
      expect(
        capturedShadow!.querySelector('.wg-tab-item[data-tab-id="2"] .wg-share-toggle-wrap')
          ?.classList.contains('syncing')
      ).toBe(true);

      await act(async () => {
        rejectToggle(new Error('network error'));
        await Promise.resolve();
        await Promise.resolve();
      });

      const sectionsAfterError = Array.from(
        capturedShadow!.querySelectorAll('.wg-tab-sec-title')
      );
      expect(sectionsAfterError.map((s) => s.textContent)).toEqual([
        'Shared with agent (0)',
        'Not shared (2)'
      ]);
    } finally {
      if (origImpl) sendMessageMock.mockImplementation(origImpl);
    }
  });

  it('filters tab sharing list by search query and groups tabs into collapsible group entries by groupTitle', async () => {
    const origImpl = sendMessageMock.getMockImplementation();
    try {
      sendMessageMock.mockImplementation((msg: { type: string }) => {
        if (msg.type === 'GET_TAB_SHARING') {
          return Promise.resolve({
            ok: true,
            supportsTabGroups: true,
            tabs: [
              {
                tabId: 10,
                windowId: 1,
                title: 'Kaggle Competition',
                url: 'https://kaggle.com/c/demo',
                active: true,
                isManaged: false,
                shared: true,
                groupId: 77,
                groupTitle: 'Research',
                groupColor: 'blue'
              },
              {
                tabId: 11,
                windowId: 1,
                title: 'ArXiv Paper',
                url: 'https://arxiv.org/abs/1234',
                active: false,
                isManaged: false,
                shared: true,
                groupId: 77,
                groupTitle: 'Research',
                groupColor: 'blue'
              },
              {
                tabId: 12,
                windowId: 1,
                title: 'Standalone Tab',
                url: 'https://example.org',
                active: false,
                isManaged: false,
                shared: true
              }
            ]
          });
        }
        return Promise.resolve(null);
      });

      mountCard(makeSnapshot(), true);

      act(() => {
        (capturedShadow!.querySelector('.wg-brand .wg-icon-btn') as HTMLButtonElement).click();
      });
      const settingsNavBtn = Array.from(
        capturedShadow!.querySelectorAll('.wg-side-nav-btn')
      ).find((el) => el.textContent === 'Settings') as HTMLButtonElement;

      await act(async () => {
        settingsNavBtn.click();
        await Promise.resolve();
        await Promise.resolve();
      });

      const groupEl = capturedShadow!.querySelector('.wg-tab-group[data-group-id="77"]') as HTMLDivElement;
      expect(groupEl).toBeTruthy();
      const groupHead = groupEl.querySelector('.wg-tab-group-head') as HTMLButtonElement;
      const groupBody = groupEl.querySelector('.wg-tab-group-body') as HTMLDivElement;
      expect(groupEl.querySelector('.wg-tab-group-name')?.textContent).toBe('Research');
      expect(groupEl.querySelector('.wg-tab-group-count')?.textContent).toBe('2');
      expect(groupHead.getAttribute('aria-expanded')).toBe('true');

      // Collapse group entry
      act(() => {
        groupHead.click();
      });
      expect(groupHead.getAttribute('aria-expanded')).toBe('false');
      expect(groupBody.classList.contains('hidden')).toBe(true);

      // Search auto-expands matching grouped entry and hides non-matching tabs
      const tabSearch = capturedShadow!.querySelector('.wg-tab-search') as HTMLInputElement;
      act(() => {
        setReactInputValue(tabSearch, 'kaggle');
      });

      const filteredBody = capturedShadow!.querySelector(
        '.wg-tab-group[data-group-id="77"] .wg-tab-group-body'
      ) as HTMLDivElement;
      expect(filteredBody.classList.contains('hidden')).toBe(false);
      expect(capturedShadow!.querySelectorAll('.wg-tab-item')).toHaveLength(1);
      expect(capturedShadow!.querySelector('.wg-tab-item')?.textContent).toContain(
        'Kaggle Competition'
      );
    } finally {
      if (origImpl) sendMessageMock.mockImplementation(origImpl);
    }
  });

  it('filters side-panel session history and renames sessions inline via RENAME_SESSION', async () => {
    const baseSnap = makeSnapshot();
    const now = Date.now();
    mountCard(
      {
        ...baseSnap,
        sessions: [
          ...baseSnap.sessions,
          {
            schemaVersion: '1.0.0',
            sessionId: 's-2',
            title: 'Billing Audit',
            createdAt: now,
            updatedAt: now,
            messageCount: 2,
            pageContextCount: 2,
            traceCount: 4
          }
        ]
      },
      true
    );
    act(() => {
      (capturedShadow!.querySelector('.wg-brand .wg-icon-btn') as HTMLButtonElement).click();
    });

    expect(capturedShadow!.querySelectorAll('.wg-ses-row')).toHaveLength(2);

    // Filter sessions via side panel search input
    const searchInput = capturedShadow!.querySelector('.wg-side-search') as HTMLInputElement;
    act(() => {
      setReactInputValue(searchInput, 'billing');
    });
    expect(capturedShadow!.querySelectorAll('.wg-ses-row')).toHaveLength(1);
    expect(capturedShadow!.querySelector('.wg-ses-title')?.textContent).toContain('Billing Audit');

    // Reset search and rename session s-2 inline
    act(() => {
      setReactInputValue(searchInput, '');
    });
    const renameBtns = capturedShadow!.querySelectorAll('.wg-ses-rename-btn');
    act(() => {
      (renameBtns[1] as HTMLButtonElement).click();
    });

    const titleInput = capturedShadow!.querySelector('.wg-ses-title-input') as HTMLInputElement;
    expect(titleInput).toBeTruthy();
    act(() => {
      setReactInputValue(titleInput, 'Invoice Check');
    });
    await act(async () => {
      titleInput.dispatchEvent(
        new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
      );
      await Promise.resolve();
    });

    expect(sendMessageMock).toHaveBeenCalledWith({
      type: 'RENAME_SESSION',
      sessionId: 's-2',
      title: 'Invoice Check'
    });
    const titlesAfter = Array.from(capturedShadow!.querySelectorAll('.wg-ses-title')).map(
      (el) => el.textContent
    );
    expect(titlesAfter).toContain('Invoice Check');
  });

  it('renders user message optimistically and clears composer immediately on Enter before RUN_AGENT_TASK resolves', async () => {
    const origImpl = sendMessageMock.getMockImplementation();
    let resolveRun!: (v: unknown) => void;

    try {
      sendMessageMock.mockImplementation((msg: { type: string }) => {
        if (msg.type === 'RUN_AGENT_TASK') {
          return new Promise<null>((resolve) => {
            resolveRun = resolve as unknown as (v: unknown) => void;
          });
        }
        return Promise.resolve(null);
      });

      const baseSnap = makeSnapshot();
      mountCard(baseSnap, true);

      const textarea = capturedShadow!.querySelector('.wg-input') as HTMLTextAreaElement;
      act(() => {
        setReactTextareaValue(textarea, 'Summarize this page');
      });

      act(() => {
        textarea.dispatchEvent(
          new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
        );
      });

      // Immediately after pressing Enter (BEFORE background IPC resolves):
      expect(textarea.value).toBe('');
      const optimisticMsgs = capturedShadow!.querySelectorAll('.wg-msg.user');
      expect(optimisticMsgs).toHaveLength(1);
      expect(optimisticMsgs[0]?.textContent).toBe('Summarize this page');

      // Once RUN_AGENT_TASK returns the persisted snapshot, no duplicate bubble renders
      const serverSnap = makeSnapshot();
      serverSnap.messages = [
        {
          id: 'srv-u1',
          role: 'user',
          text: 'Summarize this page',
          timestamp: Date.now()
        }
      ];
      await act(async () => {
        resolveRun(serverSnap);
        await Promise.resolve();
      });

      const reconciledMsgs = capturedShadow!.querySelectorAll('.wg-msg.user');
      expect(reconciledMsgs).toHaveLength(1);
      expect(reconciledMsgs[0]?.textContent).toBe('Summarize this page');
    } finally {
      if (origImpl) sendMessageMock.mockImplementation(origImpl);
    }
  });

  it('triggers background EXPORT_SESSION on header & side-panel export buttons and updates status notice', async () => {
    const origImpl = sendMessageMock.getMockImplementation();
    try {
      sendMessageMock.mockImplementation((msg: { type: string }) => {
        if (msg.type === 'EXPORT_SESSION') {
          return Promise.resolve({
            ok: true,
            filename: 'webgent-session-s-1.json',
            downloaded: true
          }) as unknown as Promise<null>;
        }
        return Promise.resolve(null);
      });

      mountCard(makeSnapshot(), true);
      const headerExportBtn = capturedShadow!.querySelector(
        '.wg-header-actions button[title="Export JSON"]'
      ) as HTMLButtonElement;
      expect(headerExportBtn).toBeTruthy();

      await act(async () => {
        headerExportBtn.click();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(sendMessageMock).toHaveBeenCalledWith({
        type: 'EXPORT_SESSION',
        sessionId: 'session-1'
      });
      expect(capturedShadow!.querySelector('.wg-status-text')?.textContent).toBe('EXPORTED JSON');

      // Also verify side panel "All" button exports all sessions (no sessionId)
      act(() => {
        (capturedShadow!.querySelector('.wg-brand .wg-icon-btn') as HTMLButtonElement).click();
      });
      const sideAllExportBtn = capturedShadow!.querySelector(
        '.wg-side-head button[title="Export all sessions JSON"]'
      ) as HTMLButtonElement;
      await act(async () => {
        sideAllExportBtn.click();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(sendMessageMock).toHaveBeenCalledWith({
        type: 'EXPORT_SESSION'
      });
    } finally {
      if (origImpl) sendMessageMock.mockImplementation(origImpl);
    }
  });

  it('renders GFM Markdown tables/bold/links, displays running spinner, and supports one-click red/green Share Tab pill', async () => {
    const origImpl = sendMessageMock.getMockImplementation();
    try {
      sendMessageMock.mockImplementation((msg: { type: string; shared?: boolean }) => {
        if (msg.type === 'TOGGLE_CURRENT_TAB_SHARED') {
          const toggled = makeSnapshot();
          toggled.sharedTabCount = msg.shared ? 1 : 0;
          toggled.excludedTabCount = msg.shared ? 0 : 1;
          toggled.currentTabId = 5;
          toggled.currentTabShared = Boolean(msg.shared);
          toggled.currentTabScriptable = true;
          return Promise.resolve(toggled) as unknown as Promise<null>;
        }
        return Promise.resolve(null);
      });

      const snap = makeSnapshot();
      snap.currentTabId = 5;
      snap.currentTabShared = false;
      snap.currentTabScriptable = true;
      snap.runState = {
        ...snap.runState,
        running: true,
        phase: 'Tool',
        step: 2,
        liveSteps: [
          {
            index: 1,
            kind: 'tool',
            toolName: 'open_tab',
            title: 'open_tab',
            detail: 'query="drone"',
            status: 'running',
            startedAt: '12:00:01'
          }
        ]
      };
      snap.messages = [
        {
          id: 'm-md',
          role: 'assistant',
          text: '### Parts List\n\n**Cheapest** option:\n\n| Part | Price |\n|---|---|\n| Motor | $12.99 |',
          timestamp: Date.now()
        }
      ];

      mountCard(snap, true);

      // GFM Markdown rendered as real HTML table, heading, and strong tags
      const md = capturedShadow!.querySelector('.wg-msg.assistant .wg-md') as HTMLDivElement;
      expect(md.querySelector('h3')?.textContent).toBe('Parts List');
      expect(md.querySelector('strong')?.textContent).toBe('Cheapest');
      expect(md.querySelector('table')).not.toBeNull();
      expect(Array.from(md.querySelectorAll('td')).map((td) => td.textContent)).toEqual([
        'Motor',
        '$12.99'
      ]);

      // Rotating spinners render on running status strip and running step line
      expect(capturedShadow!.querySelectorAll('.wg-spinner')).toHaveLength(2);

      // Share Tab button starts red/muted and flips to green/shared on click
      const sharePill = capturedShadow!.querySelector('.wg-tab-share-pill') as HTMLButtonElement;
      expect(sharePill.classList.contains('muted')).toBe(true);
      expect(sharePill.textContent).toContain('Share Tab');

      await act(async () => {
        sharePill.click();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(sendMessageMock).toHaveBeenCalledWith({
        type: 'TOGGLE_CURRENT_TAB_SHARED',
        shared: true
      });
      const updatedPill = capturedShadow!.querySelector('.wg-tab-share-pill') as HTMLButtonElement;
      expect(updatedPill.classList.contains('shared')).toBe(true);
      expect(updatedPill.textContent).toContain('Tab: Shared');
    } finally {
      if (origImpl) sendMessageMock.mockImplementation(origImpl);
    }
  });

  it('collapses back to CRT TV icon when user grabs card header to reposition while hoverExpand is enabled', () => {
    const snap = makeSnapshot({ hoverExpand: true });
    mountCard(snap, true);

    const anchor = capturedShadow!.querySelector('.wg-anchor') as HTMLDivElement;
    const header = capturedShadow!.querySelector('.wg-header') as HTMLDivElement;
    const card = capturedShadow!.querySelector('.wg-card') as HTMLDivElement;
    const tv = capturedShadow!.querySelector('.wg-tv-btn') as HTMLButtonElement;

    const makePointerEvent = (
      type: string,
      opts: { button?: number; pointerId?: number; clientX: number; clientY: number }
    ) =>
      Object.assign(
        new window.MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          button: opts.button ?? 0,
          clientX: opts.clientX,
          clientY: opts.clientY
        }),
        { pointerId: opts.pointerId ?? 1 }
      );

    expect(card.style.display).toBe('flex');

    act(() => {
      header.dispatchEvent(
        makePointerEvent('pointerdown', {
          button: 0,
          pointerId: 1,
          clientX: 300,
          clientY: 300
        })
      );
      anchor.dispatchEvent(
        makePointerEvent('pointermove', {
          pointerId: 1,
          clientX: 250,
          clientY: 260
        })
      );
    });

    // Grabbing the hover-opened card collapses it back into CRT TV icon cleanly
    expect(card.style.display).toBe('none');
    expect(tv.style.display).toBe('inline-flex');
    expect(anchor.style.left).not.toBe('');

    act(() => {
      anchor.dispatchEvent(
        makePointerEvent('pointerup', {
          pointerId: 1,
          clientX: 240,
          clientY: 250
        })
      );
    });
    expect(card.style.display).toBe('none');
  });

  it('preserves TV/cursor grab offset relative to card when hover-collapsed card is repositioned and re-expanded', () => {
    const snap = makeSnapshot({ hoverExpand: true, crtSize: 72 });
    mountCard(snap, true);

    const anchor = capturedShadow!.querySelector('.wg-anchor') as HTMLDivElement;
    const header = capturedShadow!.querySelector('.wg-header') as HTMLDivElement;
    const card = capturedShadow!.querySelector('.wg-card') as HTMLDivElement;
    const tv = capturedShadow!.querySelector('.wg-tv-btn') as HTMLButtonElement;

    // Mock layout rect so card sits at (left: 400, top: 200, width: 396, height: 520)
    card.getBoundingClientRect = () =>
      ({ left: 400, top: 200, width: 396, height: 520, right: 796, bottom: 720, x: 400, y: 200, toJSON: () => ({}) }) as DOMRect;
    anchor.getBoundingClientRect = () =>
      card.style.display === 'flex'
        ? card.getBoundingClientRect()
        : ({ left: parseInt(anchor.style.left || '562', 10), top: parseInt(anchor.style.top || '178', 10), width: 72, height: 80, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;

    const makePointerEvent = (
      type: string,
      opts: { button?: number; pointerId?: number; clientX: number; clientY: number }
    ) =>
      Object.assign(
        new window.MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          button: opts.button ?? 0,
          clientX: opts.clientX,
          clientY: opts.clientY
        }),
        { pointerId: opts.pointerId ?? 2 }
      );

    // Grab from middle of top bar: (400 + 198 = 598, 200 + 18 = 218)
    act(() => {
      header.dispatchEvent(makePointerEvent('pointerdown', { pointerId: 2, clientX: 598, clientY: 218 }));
      anchor.dispatchEvent(makePointerEvent('pointermove', { pointerId: 2, clientX: 608, clientY: 218 }));
      anchor.dispatchEvent(makePointerEvent('pointermove', { pointerId: 2, clientX: 748, clientY: 228 }));
      anchor.dispatchEvent(makePointerEvent('pointerup', { pointerId: 2, clientX: 748, clientY: 228 }));
    });

    // Collapsed TV rests centered under drop point (748 - 36 = 712, 228 - 40 = 188)
    expect(card.style.display).toBe('none');
    expect(anchor.style.left).toBe('712px');
    expect(anchor.style.top).toBe('188px');

    // Re-expand by hovering TV: card upper-left opens at (748 - 198 = 550, 228 - 18 = 210),
    // keeping cursor (748, 228) at middle of top bar (198, 18) inside card!
    act(() => {
      tv.dispatchEvent(new window.MouseEvent('mouseenter', { bubbles: true }));
      vi.advanceTimersByTime(160);
    });
    expect(card.style.display).toBe('flex');
    expect(anchor.style.left).toBe('550px');
    expect(anchor.style.top).toBe('210px');
  });

  it('displays plan step denominator instead of maxSteps and shows ~...~ waiting loader while running', () => {
    const runningSnap: UiSnapshot = {
      ...makeSnapshot({ maxSteps: 25 }),
      runState: {
        runId: 'run-plan-1',
        running: true,
        phase: 'Think',
        detail: 'Step 4',
        step: 4,
        maxSteps: 25,
        activeManagedTabs: 0,
        liveSteps: [],
        startedAt: Date.now(),
        updatedAt: Date.now()
      },
      planTree: [
        {
          schemaVersion: '1.0.0',
          id: 'p1',
          parentId: null,
          depth: 1,
          title: 'Scout links',
          goal: 'Scout',
          successCriteria: 'Done',
          status: 'completed',
          attempts: 1,
          subtasks: [],
          linkedRevisionIds: [],
          linkedArtifactIds: [],
          createdAt: 1,
          updatedAt: 2
        },
        {
          schemaVersion: '1.0.0',
          id: 'p2',
          parentId: null,
          depth: 1,
          title: 'Read top pages',
          goal: 'Read',
          successCriteria: 'Done',
          status: 'in_progress',
          attempts: 1,
          subtasks: [],
          linkedRevisionIds: [],
          linkedArtifactIds: [],
          createdAt: 1,
          updatedAt: 2
        },
        {
          schemaVersion: '1.0.0',
          id: 'p3',
          parentId: null,
          depth: 1,
          title: 'Synthesize',
          goal: 'Table',
          successCriteria: 'Done',
          status: 'pending',
          attempts: 0,
          subtasks: [],
          linkedRevisionIds: [],
          linkedArtifactIds: [],
          createdAt: 1,
          updatedAt: 2
        }
      ],
      messages: [
        {
          id: 'u1',
          role: 'user',
          text: 'Rank richest industries',
          timestamp: Date.now()
        }
      ]
    };

    mountCard(runningSnap, true);

    const statusText = capturedShadow!.querySelector('.wg-status-text') as HTMLSpanElement;
    expect(statusText.textContent).toContain('Think 2/3');
    expect(statusText.textContent).not.toContain('/25');

    const loader = capturedShadow!.querySelector('[data-testid="wg-waiting-loader"]');
    expect(loader).not.toBeNull();
    expect(loader?.textContent).not.toContain('~...~');
    expect(loader?.querySelectorAll('.wg-loader-wave > span').length).toBe(3);
  });

  it('hides the 3 green dots loader as soon as the first step appears and renders live steps in the pre-response box', () => {
    const stepActiveSnap: UiSnapshot = {
      ...makeSnapshot({ maxSteps: 10, showSteps: false }),
      runState: {
        runId: 'run-steps-live',
        running: true,
        phase: 'Run',
        detail: 'Step 1',
        step: 1,
        maxSteps: 10,
        activeManagedTabs: 0,
        liveSteps: [
          {
            index: 1,
            kind: 'tool',
            toolName: 'scan_page',
            title: 'scan_page',
            detail: 'Scanning form fields',
            status: 'running',
            startedAt: '12:00:01'
          }
        ],
        startedAt: Date.now(),
        updatedAt: Date.now()
      },
      messages: [
        {
          id: 'u-live',
          role: 'user',
          text: 'Fill the form',
          timestamp: Date.now()
        }
      ]
    };

    mountCard(stepActiveSnap, true);

    expect(capturedShadow!.querySelector('[data-testid="wg-waiting-loader"]')).toBeNull();
    const preResponseBox = capturedShadow!.querySelector(
      '.wg-messages [data-testid="wg-pre-response-box"]'
    );
    expect(preResponseBox).not.toBeNull();
    const liveStepsEl = preResponseBox?.querySelector('[data-testid="wg-live-steps"]');
    expect(liveStepsEl).not.toBeNull();
    expect(liveStepsEl?.textContent).toContain('scan_page');
    expect(liveStepsEl?.textContent).toContain('Scanning form fields');
  });

  it('renders increase_budget 1.5x prompt in chat and dispatches RESPOND_BUDGET_TIP on click', async () => {
    const budgetSnap: UiSnapshot = {
      ...makeSnapshot({ maxSteps: 10 }),
      messages: [
        {
          id: 'a-budget',
          role: 'assistant',
          text: '**Budget ran out (10/10 steps)** — task not yet accomplished.',
          timestamp: Date.now(),
          tip: {
            kind: 'increase_budget',
            currentBudget: 10,
            nextBudget: 15,
            promptText: 'Continue this task with 15 steps (1.5x)?',
            status: 'pending'
          }
        }
      ]
    };

    mountCard(budgetSnap, true);

    const buttons = Array.from(capturedShadow!.querySelectorAll('.wg-agent-tip button'));
    const acceptBtn = buttons.find((b) =>
      b.textContent?.includes('Continue (15 steps · 1.5x)')
    ) as HTMLButtonElement | undefined;
    expect(acceptBtn).toBeDefined();

    await act(async () => {
      acceptBtn!.click();
    });

    expect(sendMessageMock).toHaveBeenCalledWith({
      type: 'RESPOND_BUDGET_TIP',
      messageId: 'a-budget',
      nextBudget: 15,
      action: 'accept'
    });
  });
});
