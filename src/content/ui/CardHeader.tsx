import type { MutableRefObject, PointerEvent, RefObject } from 'react';
import { memo, useRef, useState } from 'react';
import { useRecoilState, useRecoilValue } from 'recoil';
import { sendToBg, useWebgentActions } from './actions.js';
import { headerStatusSelector, sidePanelOpenAtom } from './state.js';

interface CardHeaderProps {
  shadowRootRef: RefObject<ShadowRoot | null>;
  anchorElRef: RefObject<HTMLDivElement | null>;
  isDraggingRef: MutableRefObject<boolean>;
  clearHoverTimers: () => void;
  onMoveAnchorCommit: (x: number, y: number) => void;
  onCollapse: () => void;
}

export const CardHeader = memo(function CardHeader({
  shadowRootRef,
  anchorElRef,
  isDraggingRef,
  clearHoverTimers,
  onMoveAnchorCommit,
  onCollapse
}: CardHeaderProps) {
  const [sidePanelOpen, setSidePanelOpen] = useRecoilState(sidePanelOpenAtom);
  const status = useRecoilValue(headerStatusSelector);
  const actions = useWebgentActions(shadowRootRef);

  const [dragging, setDragging] = useState(false);
  const dragStateRef = useRef<{
    pointerId: number | null;
    startX: number;
    startY: number;
    originLeft: number;
    originTop: number;
    moved: boolean;
    lastX: number | null;
    lastY: number | null;
  }>({
    pointerId: null,
    startX: 0,
    startY: 0,
    originLeft: 0,
    originTop: 0,
    moved: false,
    lastX: null,
    lastY: null
  });

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, .wg-badge, .wg-rz')) return;
    const anchor = anchorElRef.current;
    if (!anchor) return;

    const rect = anchor.getBoundingClientRect();
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originLeft: rect.left,
      originTop: rect.top,
      moved: false,
      lastX: null,
      lastY: null
    };
    isDraggingRef.current = true;
    clearHoverTimers();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (st.pointerId !== e.pointerId) return;
    const anchor = anchorElRef.current;
    if (!anchor) return;

    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    if (!st.moved && Math.hypot(dx, dy) > 4) {
      st.moved = true;
    }
    if (!st.moved) return;

    const rect = anchor.getBoundingClientRect();
    const maxX = Math.max(10, window.innerWidth - rect.width - 10);
    const maxY = Math.max(10, window.innerHeight - rect.height - 10);
    const nextX = Math.round(Math.min(maxX, Math.max(10, st.originLeft + dx)));
    const nextY = Math.round(Math.min(maxY, Math.max(10, st.originTop + dy)));
    st.lastX = nextX;
    st.lastY = nextY;

    // Move anchor via ref to stay at 60fps without re-rendering React subtrees
    anchor.style.right = '';
    anchor.style.bottom = '';
    anchor.style.left = `${nextX}px`;
    anchor.style.top = `${nextY}px`;
  };

  const finishDrag = (e: PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (st.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(st.pointerId)) {
      e.currentTarget.releasePointerCapture(st.pointerId);
    }
    st.pointerId = null;
    isDraggingRef.current = false;
    setDragging(false);

    if (st.moved && st.lastX !== null && st.lastY !== null) {
      onMoveAnchorCommit(st.lastX, st.lastY);
    }
  };

  return (
    <div
      className={`wg-header${dragging ? ' dragging' : ''}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
    >
      <div className="wg-brand">
        <button
          type="button"
          className={`wg-icon-btn${sidePanelOpen ? ' active' : ''}`}
          title="Menu"
          onClick={(e) => {
            e.stopPropagation();
            setSidePanelOpen((prev) => !prev);
          }}
        >
          ☰
        </button>
        <span className="wg-title">Webgent</span>
        <span
          className={`wg-badge${status.configured ? '' : ' warn'}`}
          title={status.modelTitle}
          onClick={(e) => {
            e.stopPropagation();
            if (!status.configured) {
              void sendToBg({ type: 'OPEN_OPTIONS' });
            }
          }}
        >
          {status.modelLabel}
        </span>
      </div>

      <div className="wg-header-actions">
        <button
          type="button"
          className="wg-icon-btn"
          title="New session"
          onClick={(e) => {
            e.stopPropagation();
            void actions.createNewSession(false);
          }}
        >
          +
        </button>
        <button
          type="button"
          className="wg-icon-btn"
          title="Export JSON"
          onClick={(e) => {
            e.stopPropagation();
            void actions.exportSession(status.activeSessionId);
          }}
        >
          ↓
        </button>
        <button
          type="button"
          className="wg-icon-btn"
          title="Clear"
          onClick={(e) => {
            e.stopPropagation();
            void actions.clearChat();
          }}
        >
          ↺
        </button>
        <button
          type="button"
          className="wg-icon-btn"
          title="Collapse"
          onClick={(e) => {
            e.stopPropagation();
            onCollapse();
          }}
        >
          −
        </button>
      </div>
    </div>
  );
});
