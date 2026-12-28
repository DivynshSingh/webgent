import type { CSSProperties, PointerEvent, RefObject } from 'react';
import { memo, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useRecoilState, useRecoilValue, useSetRecoilState } from 'recoil';
import type { UiSnapshot } from '../../shared/types.js';
import { agentApi, useWebgentActions } from './actions.js';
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
  tvPosAtom,
  tvRelInCardAtom,
  tvWidgetStatusSelector,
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
  const [tvPos, setTvPos] = useRecoilState(tvPosAtom);
  const [tvRelInCard, setTvRelInCard] = useRecoilState(tvRelInCardAtom);
  const { crtSize } = useRecoilValue(tvWidgetStatusSelector);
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
  const tvPosRef = useRef(tvPos);
  tvPosRef.current = tvPos;
  const tvRelRef = useRef(tvRelInCard);
  tvRelRef.current = tvRelInCard;
  const crtSizeRef = useRef(crtSize);
  crtSizeRef.current = crtSize;
  const hoverExpandRef = useRef(hoverExpand);
  hoverExpandRef.current = hoverExpand;
  const mainViewRef = useRef(mainView);
  mainViewRef.current = mainView;

  const getApproxTvSize = useCallback(() => {
    const tvEl = anchorElRef.current?.querySelector('.wg-tv-btn');
    const r = tvEl?.getBoundingClientRect();
    const w = r && r.width > 0 ? r.width : crtSizeRef.current || 72;
    const h = r && r.height > 0 ? r.height : Math.round(w * 1.11);
    return { w, h };
  }, []);

  const computeCardPosFromTv = useCallback(
    (
      tvLeft: number,
      tvTop: number,
      relOverride?: { dx: number; dy: number } | null
    ): { x: number; y: number } => {
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const cardW = Math.round(
        clamp(sizeRef.current.width, MIN_CARD_W, Math.max(MIN_CARD_W, vw - 20))
      );
      const cardH = Math.round(
        clamp(sizeRef.current.height, MIN_CARD_H, Math.max(MIN_CARD_H, vh - 20))
      );
      const { w: tvW, h: tvH } = getApproxTvSize();
      const rel = relOverride ?? tvRelRef.current ?? {
        dx: cardW - tvW / 2,
        dy: cardH - tvH / 2
      };
      const tvCenterX = tvLeft + tvW / 2;
      const tvCenterY = tvTop + tvH / 2;
      const maxCardX = Math.max(10, vw - cardW - 10);
      const maxCardY = Math.max(10, vh - cardH - 10);
      return {
        x: Math.round(clamp(tvCenterX - rel.dx, 10, maxCardX)),
        y: Math.round(clamp(tvCenterY - rel.dy, 10, maxCardY))
      };
    },
    [getApproxTvSize]
  );

  const isDraggingRef = useRef(false);
  const isResizingRef = useRef(false);
  const [isDragging, setIsDragging] = useState(false);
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
      if (nextExpanded) {
        void agentApi.getUiState().then((snap) => {
          if (snap) actions.applySnapshotFromBg(snap);
        });
        if (focusInput && mainViewRef.current === 'chat') {
          window.setTimeout(() => inputElRef.current?.focus(), 20);
        }
      }
    },
    [actions, clearTimers, setExpandedState]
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

  // Unified drag state hosted on anchorElRef so hover-expand grab -> collapse -> drag
  // never drops pointer capture when the card hides.
  const anchorDragRef = useRef<{
    pointerId: number | null;
    source: 'widget' | 'header' | null;
    startX: number;
    startY: number;
    originLeft: number;
    originTop: number;
    pendingRelOffset: { dx: number; dy: number } | null;
    moved: boolean;
    lastX: number | null;
    lastY: number | null;
  }>({
    pointerId: null,
    source: null,
    startX: 0,
    startY: 0,
    originLeft: 0,
    originTop: 0,
    pendingRelOffset: null,
    moved: false,
    lastX: null,
    lastY: null
  });

  const startAnchorDrag = useCallback(
    (e: PointerEvent<HTMLElement>, source: 'widget' | 'header') => {
      const anchor = anchorElRef.current;
      if (!anchor) return;
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const cardRect = cardElRef.current?.getBoundingClientRect();
      const rect = anchor.getBoundingClientRect();
      const effCardW =
        cardRect && cardRect.width > 0
          ? cardRect.width
          : clamp(sizeRef.current.width, MIN_CARD_W, Math.max(MIN_CARD_W, vw - 20));
      const effCardH =
        cardRect && cardRect.height > 0
          ? cardRect.height
          : clamp(sizeRef.current.height, MIN_CARD_H, Math.max(MIN_CARD_H, vh - 20));
      const effCardLeft =
        cardRect && cardRect.width > 0
          ? cardRect.left
          : posRef.current.x ?? Math.max(10, vw - effCardW - 20);
      const effCardTop =
        cardRect && cardRect.height > 0
          ? cardRect.top
          : posRef.current.y ?? Math.max(10, vh - effCardH - 20);

      const pendingRelOffset =
        source === 'header'
          ? {
              dx: clamp(e.clientX - effCardLeft, 12, Math.max(12, effCardW - 12)),
              dy: clamp(e.clientY - effCardTop, 10, Math.max(10, effCardH - 10))
            }
          : tvRelRef.current;

      const { w: fallbackTvW, h: fallbackTvH } = getApproxTvSize();
      const originLeft =
        rect.width > 0
          ? rect.left
          : source === 'widget'
            ? tvPosRef.current.x ?? Math.max(10, vw - fallbackTvW - 20)
            : effCardLeft;
      const originTop =
        rect.height > 0
          ? rect.top
          : source === 'widget'
            ? tvPosRef.current.y ?? Math.max(10, vh - fallbackTvH - 20)
            : effCardTop;

      anchorDragRef.current = {
        pointerId: e.pointerId,
        source,
        startX: e.clientX,
        startY: e.clientY,
        originLeft,
        originTop,
        pendingRelOffset,
        moved: false,
        lastX: null,
        lastY: null
      };
      isDraggingRef.current = true;
      clearTimers();
      if (typeof anchor.setPointerCapture === 'function') {
        try {
          anchor.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic pointer ids in unit tests
        }
      }
      setIsDragging(true);
    },
    [clearTimers, getApproxTvSize]
  );

  const handleAnchorPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const st = anchorDragRef.current;
    if (st.pointerId !== e.pointerId) return;
    const anchor = anchorElRef.current;
    if (!anchor) return;

    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    if (!st.moved && Math.hypot(dx, dy) > 4) {
      st.moved = true;

      // If hoverExpand opened the card and the user grabs the card to reposition,
      // record the cursor's offset inside the card and collapse back to the CRT TV icon
      // right under the cursor so re-expanding restores the exact grab alignment.
      if (st.source === 'header' && hoverExpandRef.current && expandedRef.current) {
        pointerInCardRef.current = false;
        clearTimers();
        if (st.pendingRelOffset) {
          tvRelRef.current = st.pendingRelOffset;
          setTvRelInCard(st.pendingRelOffset);
        }
        flushSync(() => setExpandedState(false));
        const tvRect = anchor.getBoundingClientRect();
        const approx = getApproxTvSize();
        const tvW = tvRect.width > 0 ? tvRect.width : approx.w;
        const tvH = tvRect.height > 0 ? tvRect.height : approx.h;
        const maxX = Math.max(10, (window.innerWidth || 1280) - tvW - 10);
        const maxY = Math.max(10, (window.innerHeight || 800) - tvH - 10);
        st.originLeft = Math.round(clamp(e.clientX - tvW / 2, 10, maxX));
        st.originTop = Math.round(clamp(e.clientY - tvH / 2, 10, maxY));
        st.startX = e.clientX;
        st.startY = e.clientY;
        st.lastX = st.originLeft;
        st.lastY = st.originTop;
        anchor.style.right = '';
        anchor.style.bottom = '';
        anchor.style.left = `${st.originLeft}px`;
        anchor.style.top = `${st.originTop}px`;
        return;
      }
    }
    if (!st.moved) return;

    const rect = anchor.getBoundingClientRect();
    const { w: fallbackW, h: fallbackH } = expandedRef.current
      ? { w: sizeRef.current.width, h: sizeRef.current.height }
      : getApproxTvSize();
    const effW = rect.width > 0 ? rect.width : fallbackW;
    const effH = rect.height > 0 ? rect.height : fallbackH;
    const maxX = Math.max(10, (window.innerWidth || 1280) - effW - 10);
    const maxY = Math.max(10, (window.innerHeight || 800) - effH - 10);
    const nextX = Math.round(clamp(st.originLeft + (e.clientX - st.startX), 10, maxX));
    const nextY = Math.round(clamp(st.originTop + (e.clientY - st.startY), 10, maxY));
    st.lastX = nextX;
    st.lastY = nextY;

    anchor.style.right = '';
    anchor.style.bottom = '';
    anchor.style.left = `${nextX}px`;
    anchor.style.top = `${nextY}px`;
  };

  const finishAnchorDrag = (e: PointerEvent<HTMLDivElement>) => {
    const st = anchorDragRef.current;
    if (st.pointerId !== e.pointerId) return;
    const anchor = anchorElRef.current;
    if (
      anchor &&
      typeof anchor.hasPointerCapture === 'function' &&
      anchor.hasPointerCapture(st.pointerId)
    ) {
      anchor.releasePointerCapture(st.pointerId);
    }

    const source = st.source;
    const moved = st.moved;
    const lastX = st.lastX;
    const lastY = st.lastY;
    const relOffset = st.pendingRelOffset;

    st.pointerId = null;
    st.source = null;
    st.pendingRelOffset = null;
    isDraggingRef.current = false;
    setIsDragging(false);

    if (moved && lastX !== null && lastY !== null) {
      if (expandedRef.current) {
        // Dragged open card without collapsing: anchor card at (lastX, lastY)
        // and sync collapsed TV icon using the grab/relative offset.
        const vw = window.innerWidth || 1280;
        const vh = window.innerHeight || 800;
        const cardW = clamp(sizeRef.current.width, MIN_CARD_W, Math.max(MIN_CARD_W, vw - 20));
        const cardH = clamp(sizeRef.current.height, MIN_CARD_H, Math.max(MIN_CARD_H, vh - 20));
        const { w: tvW, h: tvH } = getApproxTvSize();
        const activeRel = relOffset ?? tvRelRef.current ?? {
          dx: cardW - tvW / 2,
          dy: cardH - tvH / 2
        };
        setTvRelInCard(activeRel);
        setCardPos({ x: lastX, y: lastY });
        setTvPos({
          x: Math.round(clamp(lastX + activeRel.dx - tvW / 2, 10, Math.max(10, vw - tvW - 10))),
          y: Math.round(clamp(lastY + activeRel.dy - tvH / 2, 10, Math.max(10, vh - tvH - 10)))
        });
      } else {
        // Dropped as collapsed TV widget (either directly or after hover-collapse):
        // preserve TV icon position AND align cardPos so expanding restores the exact
        // relative offset where the card/TV was grabbed.
        if (relOffset) {
          setTvRelInCard(relOffset);
        }
        setTvPos({ x: lastX, y: lastY });
        setCardPos(computeCardPosFromTv(lastX, lastY, relOffset));
      }
    } else if (!moved && source === 'widget') {
      setExpanded(true, true);
    }
  };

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
    if (typeof e.currentTarget.setPointerCapture === 'function') {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic events in tests
      }
    }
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
    if (
      typeof e.currentTarget.hasPointerCapture === 'function' &&
      e.currentTarget.hasPointerCapture(st.pointerId)
    ) {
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

  const activeAnchorCoords = expanded ? cardPos : (tvPos.x !== null && tvPos.y !== null ? tvPos : cardPos);
  const anchorStyle: CSSProperties =
    activeAnchorCoords.x === null || activeAnchorCoords.y === null
      ? { right: '20px', bottom: '20px' }
      : { left: `${activeAnchorCoords.x}px`, top: `${activeAnchorCoords.y}px` };

  const handleCollapse = useCallback(() => setExpanded(false), [setExpanded]);

  return (
    <>
      <HighlightsOverlay />

      <div
        ref={anchorElRef}
        className="wg-anchor"
        style={anchorStyle}
        onPointerMove={handleAnchorPointerMove}
        onPointerUp={finishAnchorDrag}
        onPointerCancel={finishAnchorDrag}
      >
        <CrtTvWidget
          isDragging={isDragging}
          isDraggingRef={isDraggingRef}
          isResizingRef={isResizingRef}
          onStartWidgetDrag={(e) => startAnchorDrag(e, 'widget')}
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
          {expanded && (
            <>
              <CardHeader
                shadowRootRef={shadowRootRef}
                isDragging={isDragging}
                onStartHeaderDrag={(e) => startAnchorDrag(e, 'header')}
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
            </>
          )}
        </div>
      </div>
    </>
  );
}
