import type { CSSProperties, MutableRefObject, PointerEvent } from 'react';
import { memo, useEffect, useLayoutEffect, useRef } from 'react';
import { useRecoilValue } from 'recoil';
import { CRT_CANVAS_H, CRT_CANVAS_W, CrtScreenEngine } from '../crtTv.js';
import { expandedAtom, tvWidgetStatusSelector } from './state.js';

interface CrtTvWidgetProps {
  isDragging?: boolean;
  isDraggingRef: MutableRefObject<boolean>;
  isResizingRef: MutableRefObject<boolean>;
  onStartWidgetDrag: (e: PointerEvent<HTMLButtonElement>) => void;
  onHoverScheduleOpen: () => void;
  onHoverCancelOpen: () => void;
}

export const CrtTvWidget = memo(function CrtTvWidget({
  isDragging = false,
  isDraggingRef,
  isResizingRef,
  onStartWidgetDrag,
  onHoverScheduleOpen,
  onHoverCancelOpen
}: CrtTvWidgetProps) {
  const expanded = useRecoilValue(expandedAtom);
  const { crtSize, running, configured } = useRecoilValue(tvWidgetStatusSelector);

  const tvBtnRef = useRef<HTMLButtonElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<CrtScreenEngine | null>(null);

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

  const clampedPx = Math.min(140, Math.max(48, Math.round(crtSize)));
  const ledClass = `wg-tv-led ${running ? 'running' : configured ? '' : 'unconfigured'}`;

  return (
    <button
      ref={tvBtnRef}
      type="button"
      className={`wg-tv-btn${isDragging ? ' dragging' : ''}`}
      aria-label="Webgent CRT Agent"
      style={
        {
          '--wg-tv-w': `${clampedPx}px`,
          display: expanded ? 'none' : 'inline-flex'
        } as CSSProperties
      }
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        onStartWidgetDrag(e);
      }}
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
