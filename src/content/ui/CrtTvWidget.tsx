import type { CSSProperties, MutableRefObject, PointerEvent, RefObject } from 'react';
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRecoilValue } from 'recoil';
import { CRT_CANVAS_H, CRT_CANVAS_W, CrtScreenEngine } from '../crtTv.js';
import { expandedAtom, tvWidgetStatusSelector } from './state.js';

interface CrtTvWidgetProps {
  anchorElRef: RefObject<HTMLDivElement | null>;
  isDraggingRef: MutableRefObject<boolean>;
  isResizingRef: MutableRefObject<boolean>;
  clearHoverTimers: () => void;
  onExpand: (focusInput: boolean) => void;
  onMoveAnchorCommit: (x: number, y: number) => void;
  onHoverScheduleOpen: () => void;
  onHoverCancelOpen: () => void;
}

export const CrtTvWidget = memo(function CrtTvWidget({
  anchorElRef,
  isDraggingRef,
  isResizingRef,
  clearHoverTimers,
  onExpand,
  onMoveAnchorCommit,
  onHoverScheduleOpen,
  onHoverCancelOpen
}: CrtTvWidgetProps) {
  const expanded = useRecoilValue(expandedAtom);
  const { crtSize, running, configured } = useRecoilValue(tvWidgetStatusSelector);

  const tvBtnRef = useRef<HTMLButtonElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<CrtScreenEngine | null>(null);
  const [dragging, setDragging] = useState(false);

  const hoverHandlersRef = useRef({ onHoverScheduleOpen, onHoverCancelOpen });
  hoverHandlersRef.current = { onHoverScheduleOpen, onHoverCancelOpen };

  useLayoutEffect(() => {
    const btn = tvBtnRef.current;
    if (!btn) return;
    const onEnter = () => {
      if (!isDraggingRef.current && !isResizingRef.current) {
        hoverHandlersRef.current.onHoverScheduleOpen();
      }
    };
    const onLeave = () => {
      hoverHandlersRef.current.onHoverCancelOpen();
    };
    btn.addEventListener('mouseenter', onEnter);
    btn.addEventListener('mouseleave', onLeave);
    return () => {
      btn.removeEventListener('mouseenter', onEnter);
      btn.removeEventListener('mouseleave', onLeave);
    };
  }, [isDraggingRef, isResizingRef]);

  const dragRef = useRef<{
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

  useEffect(() => {
    const engine = new CrtScreenEngine();
    engineRef.current = engine;
    if (canvasRef.current) {
      engine.attachCanvas(canvasRef.current);
    }
    return () => {
      engine.detachCanvas();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setRunning(running);
  }, [running]);

  useEffect(() => {
    engineRef.current?.setActive(!expanded);
  }, [expanded]);

  const handlePointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    const anchor = anchorElRef.current;
    if (!anchor) return;

    const rect = anchor.getBoundingClientRect();
    dragRef.current = {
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

  const handlePointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const st = dragRef.current;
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

    // Update position directly on anchor during drag so React avoids 60fps tree re-renders
    anchor.style.right = '';
    anchor.style.bottom = '';
    anchor.style.left = `${nextX}px`;
    anchor.style.top = `${nextY}px`;
  };

  const finishDrag = (e: PointerEvent<HTMLButtonElement>) => {
    const st = dragRef.current;
    if (st.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(st.pointerId)) {
      e.currentTarget.releasePointerCapture(st.pointerId);
    }
    st.pointerId = null;
    isDraggingRef.current = false;
    setDragging(false);

    if (st.moved && st.lastX !== null && st.lastY !== null) {
      onMoveAnchorCommit(st.lastX, st.lastY);
    } else if (!st.moved) {
      onExpand(true);
    }
  };

  const clampedPx = Math.min(140, Math.max(48, Math.round(crtSize)));
  const ledClass = `wg-tv-led ${running ? 'running' : configured ? '' : 'unconfigured'}`;

  return (
    <button
      ref={tvBtnRef}
      type="button"
      className={`wg-tv-btn${dragging ? ' dragging' : ''}`}
      aria-label="Webgent CRT Agent"
      style={
        {
          '--wg-tv-w': `${clampedPx}px`,
          display: expanded ? 'none' : 'inline-flex'
        } as CSSProperties
      }
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
    >
      <div className="wg-tv-antennas">
        <div className="wg-tv-rod left" />
        <div className="wg-tv-rod right" />
        <div className="wg-tv-mount" />
      </div>

      <div className="wg-tv-cabinet">
        <div className="wg-tv-bezel">
          <div className="wg-tv-glass">
            <canvas
              ref={canvasRef}
              className="wg-tv-canvas"
              width={CRT_CANVAS_W}
              height={CRT_CANVAS_H}
            />
            <div className="wg-tv-dome" />
          </div>
        </div>

        <div className="wg-tv-controls">
          <span className="wg-tv-dial" />
          <span className="wg-tv-dial alt" />
          <div className="wg-tv-pbtns">
            <span className="wg-tv-pbtn" />
            <span className="wg-tv-pbtn" />
            <span className="wg-tv-pbtn" />
          </div>
          <span className={ledClass} />
        </div>
      </div>

      <div className="wg-tv-feet">
        <span className="wg-tv-foot" />
        <span className="wg-tv-foot" />
      </div>
    </button>
  );
});
