import type { CSSProperties, PointerEvent, RefObject } from 'react';
import { memo, useCallback, useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { useRecoilState, useRecoilValue, useSetRecoilState } from 'recoil';
import type { UiSnapshot } from '../../shared/types.js';
import { useWebgentActions } from './actions.js';
import { CardHeader } from './CardHeader.js';
import { ChatView } from './ChatView.js';
import { CrtTvWidget } from './CrtTvWidget.js';
import { SidePanel } from './SidePanel.js';
import {
  cardPosAtom,
  cardSizeAtom,
  expandedAtom,
  highlightsAtom,
  hoverExpandSelector,
  mainViewAtom,
  type HighlightRect
} from './state.js';
import {
  clamp,
  DEFAULT_CARD_PREFS,
  isEditableTarget,
  MIN_CARD_H,
  MIN_CARD_W
} from './styles.js';
import { TabSharingView } from './TabSharingView.js';

type ResizeDir = 'n' | 's' | 'w' | 'e' | 'nw' | 'ne' | 'sw' | 'se';
const RESIZE_DIRS: ResizeDir[] = ['n', 's', 'w', 'e', 'nw', 'ne', 'sw', 'se'];

export type WebgentBridgeCommand =
  | { type: 'snapshot'; snapshot: UiSnapshot }
  | { type: 'setExpanded'; expanded: boolean; focusInput: boolean }
  | { type: 'toggleExpanded'; force?: boolean }
  | { type: 'storedSize'; width: number; height: number }
  | { type: 'highlights'; rects: HighlightRect[] };

export type WebgentBridgeListener = (cmd: WebgentBridgeCommand) => void;

export interface WebgentBridge {
  subscribe: (listener: WebgentBridgeListener) => () => void;
}

const HighlightsOverlay = memo(function HighlightsOverlay() {
  const highlights = useRecoilValue(highlightsAtom);
  return (
    <div className="wg-highlights">
      {highlights.map((r, i) => (
        <div
          key={`hl-${i}`}
          className="wg-hl-box"
          style={{
            top: `${r.top}px`,
            left: `${r.left}px`,
            width: `${Math.max(12, r.width)}px`,
            height: `${Math.max(12, r.height)}px`
          }}
        />
      ))}
    </div>
  );
});

interface WebgentAppProps {
  shadowRootRef: RefObject<ShadowRoot | null>;
  hostEl: HTMLDivElement;
  bridge: WebgentBridge;
}

export function WebgentApp({ shadowRootRef, hostEl, bridge }: WebgentAppProps) {
  const [expanded, setExpandedState] = useRecoilState(expandedAtom);
  const [cardSize, setCardSize] = useRecoilState(cardSizeAtom);
  const [cardPos, setCardPos] = useRecoilState(cardPosAtom);
  const setHighlights = useSetRecoilState(highlightsAtom);
  const hoverExpand = useRecoilValue(hoverExpandSelector);
  const mainView = useRecoilValue(mainViewAtom);
  const actions = useWebgentActions(shadowRootRef);

  const anchorElRef = useRef<HTMLDivElement | null>(null);
  const cardElRef = useRef<HTMLDivElement | null>(null);
  const inputElRef = useRef<HTMLTextAreaElement>(null);

  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  const sizeRef = useRef(cardSize);
  sizeRef.current = cardSize;
  const posRef = useRef(cardPos);
  posRef.current = cardPos;
  const hoverExpandRef = useRef(hoverExpand);
  hoverExpandRef.current = hoverExpand;
  const mainViewRef = useRef(mainView);
  mainViewRef.current = mainView;

  const isDraggingRef = useRef(false);
  const isResizingRef = useRef(false);
  const pointerInCardRef = useRef(false);
  const hoverOpenTimerRef = useRef<number | null>(null);
  const hoverCollapseTimerRef = useRef<number | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (hoverOpenTimerRef.current !== null) {
      window.clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
    if (hoverCollapseTimerRef.current !== null) {
      window.clearTimeout(hoverCollapseTimerRef.current);
      hoverCollapseTimerRef.current = null;
    }
  }, []);

  const isCardFocused = useCallback((): boolean => {
    const active = shadowRootRef.current?.activeElement;
    return Boolean(active && cardElRef.current?.contains(active));
  }, [shadowRootRef]);

  const setExpanded = useCallback(
    (nextExpanded: boolean, focusInput = true) => {
      clearTimers();
      setExpandedState(nextExpanded);
      if (nextExpanded && focusInput && mainViewRef.current === 'chat') {
        window.setTimeout(() => inputElRef.current?.focus(), 20);
      }
    },
    [clearTimers, setExpandedState]
  );

  const scheduleAutoCollapse = useCallback(() => {
    if (
      !hoverExpandRef.current ||
      !expandedRef.current ||
      isDraggingRef.current ||
      isResizingRef.current
    ) {
      return;
    }
    if (hoverCollapseTimerRef.current !== null) {
      window.clearTimeout(hoverCollapseTimerRef.current);
    }
    hoverCollapseTimerRef.current = window.setTimeout(() => {
      hoverCollapseTimerRef.current = null;
      if (
        hoverExpandRef.current &&
        expandedRef.current &&
        !pointerInCardRef.current &&
        !isCardFocused() &&
        !isDraggingRef.current &&
        !isResizingRef.current
      ) {
        flushSync(() => setExpanded(false));
      }
    }, 220);
  }, [isCardFocused, setExpanded]);

  const scheduleHoverOpen = useCallback(() => {
    if (
      !hoverExpandRef.current ||
      expandedRef.current ||
      isDraggingRef.current ||
      isResizingRef.current
    ) {
      return;
    }
    clearTimers();
    hoverOpenTimerRef.current = window.setTimeout(() => {
      hoverOpenTimerRef.current = null;
      if (
        !expandedRef.current &&
        !isDraggingRef.current &&
        !isResizingRef.current &&
        hoverExpandRef.current
      ) {
        flushSync(() => setExpanded(true, false));
      }
    }, 130);
  }, [clearTimers, setExpanded]);

  const cancelHoverOpen = useCallback(() => {
    if (hoverOpenTimerRef.current !== null) {
      window.clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
  }, []);

  const commitAnchorPos = useCallback(
    (x: number, y: number) => {
      setCardPos({ x, y });
    },
    [setCardPos]
  );

  const flashHighlights = useCallback(
    (rects: HighlightRect[]) => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = null;
      }
      const valid = rects.filter((r) => r.width > 0 || r.height > 0);
      setHighlights(valid);
      if (valid.length > 0) {
        highlightTimerRef.current = window.setTimeout(() => {
          setHighlights([]);
        }, 4500);
      }
    },
    [setHighlights]
  );

  // Subscribe cleanly to host bridge commands without imperative controller refs
  useLayoutEffect(() => {
    return bridge.subscribe((cmd) => {
      switch (cmd.type) {
        case 'snapshot':
          actions.applySnapshotFromBg(cmd.snapshot);
          break;
        case 'setExpanded':
          setExpanded(cmd.expanded, cmd.focusInput);
          break;
        case 'toggleExpanded':
          setExpanded(
            typeof cmd.force === 'boolean' ? cmd.force : !expandedRef.current,
            true
          );
          break;
        case 'storedSize':
          setCardSize({ width: cmd.width, height: cmd.height });
          break;
        case 'highlights':
          flashHighlights(cmd.rects);
          break;
      }
    });
  }, [bridge, actions, setExpanded, setCardSize, flashHighlights]);

  // Native hover & focusout listeners on card chassis
  useLayoutEffect(() => {
    const cardEl = cardElRef.current;
    if (!cardEl) return;

    const onEnter = () => {
      pointerInCardRef.current = true;
      if (hoverCollapseTimerRef.current !== null) {
        window.clearTimeout(hoverCollapseTimerRef.current);
        hoverCollapseTimerRef.current = null;
      }
    };
    const onLeave = () => {
      pointerInCardRef.current = false;
      scheduleAutoCollapse();
    };
    const onFocusOut = () => {
      window.setTimeout(() => {
        if (!pointerInCardRef.current && !isCardFocused()) {
          scheduleAutoCollapse();
        }
      }, 110);
    };

    cardEl.addEventListener('mouseenter', onEnter);
    cardEl.addEventListener('mouseleave', onLeave);
    cardEl.addEventListener('focusout', onFocusOut);
    return () => {
      cardEl.removeEventListener('mouseenter', onEnter);
      cardEl.removeEventListener('mouseleave', onLeave);
      cardEl.removeEventListener('focusout', onFocusOut);
    };
  }, [scheduleAutoCollapse, isCardFocused]);

  // Global Shift+W shortcut & window resize clamping
  useLayoutEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        (e.key === 'W' || e.key === 'w') &&
        document.activeElement !== hostEl &&
        !isEditableTarget(document.activeElement)
      ) {
        e.preventDefault();
        flushSync(() => setExpanded(true, true));
      }
    };

    const onResize = () => {
      const p = posRef.current;
      if (p.x === null || p.y === null) return;
      const anchor = anchorElRef.current;
      const rect = anchor?.getBoundingClientRect();
      const s = sizeRef.current;
      const rectW = rect?.width ?? s.width;
      const rectH = rect?.height ?? s.height;
      const maxX = Math.max(10, window.innerWidth - rectW - 10);
      const maxY = Math.max(10, window.innerHeight - rectH - 10);
      const clampedX = Math.min(maxX, Math.max(10, p.x));
      const clampedY = Math.min(maxY, Math.max(10, p.y));
      if (clampedX !== p.x || clampedY !== p.y) {
        setCardPos({ x: clampedX, y: clampedY });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
      clearTimers();
    };
  }, [hostEl, setExpanded, setCardPos, clearTimers]);

  // Ref-based resize gesture so 60fps resizing never triggers full React tree re-renders
  const resizeRef = useRef<{
    dir: ResizeDir | null;
    pointerId: number | null;
    startX: number;
    startY: number;
    startRect: { left: number; top: number; width: number; height: number };
    startedBottomRightAnchored: boolean;
    lastWidth: number;
    lastHeight: number;
    lastX: number | null;
    lastY: number | null;
  }>({
    dir: null,
    pointerId: null,
    startX: 0,
    startY: 0,
    startRect: {
      left: 0,
      top: 0,
      width: DEFAULT_CARD_PREFS.width,
      height: DEFAULT_CARD_PREFS.height
    },
    startedBottomRightAnchored: false,
    lastWidth: DEFAULT_CARD_PREFS.width,
    lastHeight: DEFAULT_CARD_PREFS.height,
    lastX: null,
    lastY: null
  });

  const handleResizeDown = (dir: ResizeDir, e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const rect = cardElRef.current?.getBoundingClientRect();
    const curW = rect?.width || sizeRef.current.width;
    const curH = rect?.height || sizeRef.current.height;
    resizeRef.current = {
      dir,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startRect: {
        left: rect?.left ?? 0,
        top: rect?.top ?? 0,
        width: curW,
        height: curH
      },
      startedBottomRightAnchored: posRef.current.x === null && posRef.current.y === null,
      lastWidth: Math.round(curW),
      lastHeight: Math.round(curH),
      lastX: posRef.current.x,
      lastY: posRef.current.y
    };
    isResizingRef.current = true;
    clearTimers();
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleResizeMove = (e: PointerEvent<HTMLDivElement>) => {
    const st = resizeRef.current;
    if (st.pointerId !== e.pointerId || !st.dir) return;
    const card = cardElRef.current;
    const anchor = anchorElRef.current;
    if (!card || !anchor) return;

    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    const maxW = Math.max(MIN_CARD_W, window.innerWidth - 20);
    const maxH = Math.max(MIN_CARD_H, window.innerHeight - 20);

    let nextW = st.startRect.width;
    let nextH = st.startRect.height;
    let nextLeft = st.startRect.left;
    let nextTop = st.startRect.top;

    if (st.dir.includes('e')) nextW = clamp(st.startRect.width + dx, MIN_CARD_W, maxW);
    if (st.dir.includes('s')) nextH = clamp(st.startRect.height + dy, MIN_CARD_H, maxH);
    if (st.dir.includes('w')) {
      nextW = clamp(st.startRect.width - dx, MIN_CARD_W, maxW);
      nextLeft = st.startRect.left + (st.startRect.width - nextW);
    }
    if (st.dir.includes('n')) {
      nextH = clamp(st.startRect.height - dy, MIN_CARD_H, maxH);
      nextTop = st.startRect.top + (st.startRect.height - nextH);
    }

    const roundedW = Math.round(nextW);
    const roundedH = Math.round(nextH);
    const keepPinned =
      st.startedBottomRightAnchored && !st.dir.includes('e') && !st.dir.includes('s');

    st.lastWidth = roundedW;
    st.lastHeight = roundedH;
    card.style.width = `${roundedW}px`;
    card.style.height = `${roundedH}px`;

    if (keepPinned) {
      st.lastX = null;
      st.lastY = null;
      anchor.style.left = '';
      anchor.style.top = '';
      anchor.style.right = '20px';
      anchor.style.bottom = '20px';
    } else {
      const clampedX = Math.round(
        clamp(nextLeft, 10, Math.max(10, window.innerWidth - nextW - 10))
      );
      const clampedY = Math.round(
        clamp(nextTop, 10, Math.max(10, window.innerHeight - nextH - 10))
      );
      st.lastX = clampedX;
      st.lastY = clampedY;
      anchor.style.right = '';
      anchor.style.bottom = '';
      anchor.style.left = `${clampedX}px`;
      anchor.style.top = `${clampedY}px`;
    }
  };

  const handleResizeUp = (e: PointerEvent<HTMLDivElement>) => {
    const st = resizeRef.current;
    if (st.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(st.pointerId)) {
      e.currentTarget.releasePointerCapture(st.pointerId);
    }
    st.pointerId = null;
    st.dir = null;
    isResizingRef.current = false;

    setCardSize({ width: st.lastWidth, height: st.lastHeight });
    setCardPos({ x: st.lastX, y: st.lastY });
    void actions.persistSize(st.lastWidth, st.lastHeight);
  };

  const maxW = Math.max(MIN_CARD_W, (window.innerWidth || 1280) - 20);
  const maxH = Math.max(MIN_CARD_H, (window.innerHeight || 800) - 20);
  const clampedWidth = Math.round(clamp(cardSize.width, MIN_CARD_W, maxW));
  const clampedHeight = Math.round(clamp(cardSize.height, MIN_CARD_H, maxH));

  const anchorStyle: CSSProperties =
    cardPos.x === null || cardPos.y === null
      ? { right: '20px', bottom: '20px' }
      : { left: `${cardPos.x}px`, top: `${cardPos.y}px` };

  const handleCollapse = useCallback(() => setExpanded(false), [setExpanded]);

  return (
    <>
      <HighlightsOverlay />

      <div ref={anchorElRef} className="wg-anchor" style={anchorStyle}>
        <CrtTvWidget
          anchorElRef={anchorElRef}
          isDraggingRef={isDraggingRef}
          isResizingRef={isResizingRef}
          clearHoverTimers={clearTimers}
          onExpand={(focus) => setExpanded(true, focus)}
          onMoveAnchorCommit={commitAnchorPos}
          onHoverScheduleOpen={scheduleHoverOpen}
          onHoverCancelOpen={cancelHoverOpen}
        />

        <div
          ref={cardElRef}
          tabIndex={-1}
          className="wg-card"
          style={{
            display: expanded ? 'flex' : 'none',
            width: `${clampedWidth}px`,
            height: `${clampedHeight}px`
          }}
        >
          <CardHeader
            shadowRootRef={shadowRootRef}
            anchorElRef={anchorElRef}
            isDraggingRef={isDraggingRef}
            clearHoverTimers={clearTimers}
            onMoveAnchorCommit={commitAnchorPos}
            onCollapse={handleCollapse}
          />

          <div className="wg-body-shell">
            <SidePanel shadowRootRef={shadowRootRef} />
            <main className="wg-main-pane">
              <ChatView
                shadowRootRef={shadowRootRef}
                inputElRef={inputElRef}
                onCollapse={handleCollapse}
              />
              <TabSharingView shadowRootRef={shadowRootRef} />
            </main>
          </div>

          {RESIZE_DIRS.map((dir) => (
            <div
              key={dir}
              className={`wg-rz wg-rz-${dir}`}
              onPointerDown={(e) => handleResizeDown(dir, e)}
              onPointerMove={handleResizeMove}
              onPointerUp={handleResizeUp}
              onPointerCancel={handleResizeUp}
            />
          ))}
        </div>
      </div>
    </>
  );
}
