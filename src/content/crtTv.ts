export const CRT_TV_STYLES = `
.wg-tv-btn {
  --wg-tv-w: 72px;
  position: relative;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  background: transparent;
  border: none;
  padding: 0;
  margin: 0;
  cursor: grab;
  opacity: 0.9;
  transition: opacity 0.16s ease, transform 0.16s ease, filter 0.16s ease;
  filter: drop-shadow(0 8px 18px rgba(0, 0, 0, 0.68));
}

.wg-tv-btn:hover {
  opacity: 1;
  transform: translateY(-2px);
}

.wg-tv-btn.dragging {
  cursor: grabbing;
  opacity: 1;
  transform: none;
}

/* Twin V-shaped rabbit-ear antennas */
.wg-tv-antennas {
  position: relative;
  width: calc(var(--wg-tv-w) * 0.56);
  height: calc(var(--wg-tv-w) * 0.28);
  pointer-events: none;
}

.wg-tv-mount {
  position: absolute;
  bottom: -1px;
  left: 50%;
  transform: translateX(-50%);
  width: calc(var(--wg-tv-w) * 0.18);
  height: calc(var(--wg-tv-w) * 0.065);
  border-radius: 3px 3px 0 0;
  background: #2b2e35;
  border: 1px solid #454a54;
  border-bottom: none;
}

.wg-tv-rod {
  position: absolute;
  bottom: 1px;
  left: 50%;
  width: 2px;
  height: calc(var(--wg-tv-w) * 0.3);
  margin-left: -1px;
  background: linear-gradient(180deg, #9ca3af 0%, #525761 100%);
  transform-origin: bottom center;
  border-radius: 1px;
}

.wg-tv-rod::after {
  content: "";
  position: absolute;
  top: -2px;
  left: 50%;
  transform: translateX(-50%);
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: #cbd0d8;
}

.wg-tv-rod.left {
  transform: rotate(-31deg);
}

.wg-tv-rod.right {
  transform: rotate(31deg);
}

/* Tabletop CRT TV cabinet with thick outer rim */
.wg-tv-cabinet {
  position: relative;
  width: var(--wg-tv-w);
  height: calc(var(--wg-tv-w) * 0.78);
  padding: calc(var(--wg-tv-w) * 0.085);
  border-radius: calc(var(--wg-tv-w) * 0.11);
  background: linear-gradient(160deg, #32363e 0%, #1c1e23 55%, #121317 100%);
  border: 1px solid #454a54;
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.1),
    inset 0 -2px 4px rgba(0, 0, 0, 0.7);
  display: flex;
  align-items: stretch;
  gap: calc(var(--wg-tv-w) * 0.065);
}

/* Thick recessed CRT screen bezel */
.wg-tv-bezel {
  flex: 1;
  min-width: 0;
  padding: calc(var(--wg-tv-w) * 0.045);
  border-radius: calc(var(--wg-tv-w) * 0.1);
  background: #0c0d10;
  border: 1px solid #262930;
  box-shadow:
    inset 0 2px 5px rgba(0, 0, 0, 0.92),
    0 1px 0 rgba(255, 255, 255, 0.06);
  display: flex;
}

/* Bulging curved CRT glass aperture */
.wg-tv-glass {
  position: relative;
  flex: 1;
  width: 100%;
  height: 100%;
  border-radius: 17% / 22%;
  overflow: hidden;
  background: #060708;
  box-shadow:
    inset 0 0 8px rgba(0, 0, 0, 0.85),
    0 0 1px rgba(255, 255, 255, 0.1);
}

.wg-tv-canvas {
  display: block;
  width: 100%;
  height: 100%;
  /* Subtle low-magnification convex glass distortion */
  transform: scale(1.045);
  transform-origin: center center;
}

/* Curved dome highlight + CRT scanline glass overlay */
.wg-tv-dome {
  position: absolute;
  inset: 0;
  pointer-events: none;
  border-radius: inherit;
  background:
    radial-gradient(
      ellipse at 30% 24%,
      rgba(255, 255, 255, 0.22) 0%,
      rgba(255, 255, 255, 0.05) 34%,
      transparent 60%
    ),
    radial-gradient(
      ellipse at 50% 50%,
      transparent 52%,
      rgba(0, 0, 0, 0.36) 82%,
      rgba(0, 0, 0, 0.8) 100%
    ),
    repeating-linear-gradient(
      0deg,
      rgba(255, 255, 255, 0.04) 0px,
      rgba(255, 255, 255, 0.04) 1px,
      transparent 1px,
      transparent 2.5px
    );
  box-shadow: inset 0 1px 3px rgba(255, 255, 255, 0.14);
}

/* Vintage right-side TV dials, buttons, speaker vents, and LED */
.wg-tv-controls {
  width: calc(var(--wg-tv-w) * 0.17);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  padding: 2px 0;
  flex-shrink: 0;
}

.wg-tv-dial {
  position: relative;
  width: calc(var(--wg-tv-w) * 0.125);
  height: calc(var(--wg-tv-w) * 0.125);
  border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, #4b505a, #1d2026);
  border: 1px solid #0b0c0e;
  box-shadow: 0 1px 0 rgba(255, 255, 255, 0.1);
}

.wg-tv-dial::after {
  content: "";
  position: absolute;
  top: 2px;
  left: 50%;
  width: 1px;
  height: 38%;
  background: #b5bac2;
  transform: translateX(-50%) rotate(25deg);
  transform-origin: bottom center;
}

.wg-tv-dial.alt::after {
  transform: translateX(-50%) rotate(-40deg);
}

.wg-tv-pbtns {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  align-items: center;
}

.wg-tv-pbtn {
  width: 82%;
  height: calc(var(--wg-tv-w) * 0.045);
  border-radius: 1px;
  background: #2b2e36;
  border: 1px solid #14161a;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12);
}

.wg-tv-led {
  width: calc(var(--wg-tv-w) * 0.065);
  height: calc(var(--wg-tv-w) * 0.065);
  border-radius: 50%;
  background: #8e949e;
  box-shadow: 0 0 3px rgba(142, 148, 158, 0.45);
}

.wg-tv-led.running {
  background: #84cc9e;
  box-shadow: 0 0 6px rgba(132, 204, 158, 0.85);
  animation: wg-rec 1.1s steps(2, start) infinite;
}

.wg-tv-led.unconfigured {
  background: #c89b54;
  box-shadow: 0 0 5px rgba(200, 155, 84, 0.65);
}

/* Tabletop TV stubby feet */
.wg-tv-feet {
  width: calc(var(--wg-tv-w) * 0.78);
  height: calc(var(--wg-tv-w) * 0.055);
  display: flex;
  justify-content: space-between;
  pointer-events: none;
}

.wg-tv-foot {
  width: calc(var(--wg-tv-w) * 0.13);
  height: 100%;
  background: #14161a;
  border: 1px solid #2b2e36;
  border-top: none;
  border-radius: 0 0 2px 2px;
}
`;

export type ScreenMode = 'static' | 'glitch' | 'smile';

export const CRT_CANVAS_W = 96;
export const CRT_CANVAS_H = 72;

const SMPTE_TOP = [
  '#d6d6d6',
  '#dede1a',
  '#1cdede',
  '#1ade1a',
  '#de1ade',
  '#de1a1a',
  '#1a1ade'
];
const SMPTE_MID = [
  '#1a1ade',
  '#0f0f12',
  '#de1ade',
  '#0f0f12',
  '#1cdede',
  '#0f0f12',
  '#d6d6d6'
];
const SMPTE_BOT = ['#1cdede', '#d6d6d6', '#1a1ade', '#0d0d10'];

/**
 * Pure canvas rendering state machine for the CRT TV widget:
 * jumping static -> random 10-15s right/left color bar glitch -> AI smiling phosphor screen -> static.
 */
export class CrtScreenEngine {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private noiseFrame: ImageData | null = null;

  private active = false;
  private running = false;
  private rafId: number | null = null;
  private lastDrawMs = 0;
  private visibilityListener: (() => void) | null = null;

  private mode: ScreenMode = 'static';
  private modeStartedAt = 0;
  private nextGlitchAt = 0;
  private smileUntil = 0;
  private nextStaticJumpAt = 0;
  private staticJumpX = 0;
  private staticJumpRot = 0;

  constructor(canvas?: HTMLCanvasElement) {
    const now = performance.now();
    this.mode = 'static';
    this.modeStartedAt = now;
    this.nextGlitchAt = now + randomRange(10000, 15000);
    if (canvas) {
      this.attachCanvas(canvas);
    }
  }

  attachCanvas(canvas: HTMLCanvasElement): void {
    this.canvas = canvas;
    try {
      this.ctx = canvas.getContext('2d');
    } catch {
      this.ctx = null;
    }
    this.noiseFrame = this.ctx
      ? this.ctx.createImageData(CRT_CANVAS_W, CRT_CANVAS_H)
      : null;
  }

  detachCanvas(): void {
    this.stopLoop();
    this.canvas = null;
    this.ctx = null;
    this.noiseFrame = null;
  }

  setRunning(running: boolean): void {
    this.running = running;
  }

  setActive(visible: boolean): void {
    if (this.active === visible) return;
    this.active = visible;
    if (visible) {
      if (!this.visibilityListener && typeof document?.addEventListener === 'function') {
        this.visibilityListener = () => {
          if (document.hidden) {
            this.stopLoop();
          } else if (this.active) {
            this.startLoop();
          }
        };
        document.addEventListener('visibilitychange', this.visibilityListener);
      }
      if (!document?.hidden) {
        this.startLoop();
      }
    } else {
      if (this.visibilityListener && typeof document?.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', this.visibilityListener);
        this.visibilityListener = null;
      }
      this.stopLoop();
    }
  }

  get screenMode(): ScreenMode {
    return this.mode;
  }

  private startLoop(): void {
    if (this.rafId !== null) return;
    if (!this.ctx || typeof window.requestAnimationFrame !== 'function') return;
    const tick = (now: number) => {
      if (!this.active || document.hidden) {
        this.rafId = null;
        return;
      }
      const interval = this.mode === 'static' ? 110 : 42;
      if (now - this.lastDrawMs >= interval) {
        this.lastDrawMs = now;
        this.stepAndDraw(now);
      }
      this.rafId = window.requestAnimationFrame(tick);
    };
    this.rafId = window.requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  stepAndDraw(now: number): void {
    const ctx = this.ctx;
    if (!ctx) return;

    if (this.mode === 'static') {
      if (now >= this.nextGlitchAt) {
        this.mode = 'glitch';
        this.modeStartedAt = now;
      }
    } else if (this.mode === 'glitch') {
      if (now - this.modeStartedAt >= 760) {
        this.mode = 'smile';
        this.modeStartedAt = now;
        this.smileUntil = now + randomRange(4500, 6200);
      }
    } else if (this.mode === 'smile') {
      if (now >= this.smileUntil) {
        this.mode = 'static';
        this.modeStartedAt = now;
        this.nextGlitchAt = now + randomRange(10000, 15000);
      }
    }

    if (this.mode === 'static') {
      this.drawStatic(ctx, now);
    } else if (this.mode === 'glitch') {
      this.drawColorGlitch(ctx, now - this.modeStartedAt);
    } else {
      this.drawAiSmile(ctx, now, now - this.modeStartedAt);
    }
  }

  private drawStatic(ctx: CanvasRenderingContext2D, now: number): void {
    if (this.noiseFrame) {
      const data = this.noiseFrame.data;
      for (let i = 0; i < data.length; i += 4) {
        const base = 70 + Math.random() * 145;
        data[i] = Math.min(255, base + (Math.random() - 0.5) * 34);
        data[i + 1] = Math.min(255, base + (Math.random() - 0.5) * 30);
        data[i + 2] = Math.min(255, base + (Math.random() - 0.5) * 38);
        data[i + 3] = 255;
      }
      ctx.putImageData(this.noiseFrame, 0, 0);
    }

    if (now >= this.nextStaticJumpAt && this.canvas) {
      this.nextStaticJumpAt = now + randomRange(70, 220);
      const bigJump = Math.random() < 0.25;
      this.staticJumpX = bigJump ? (Math.random() < 0.5 ? -3 : 3) : (Math.random() - 0.5) * 2.4;
      this.staticJumpRot = bigJump ? (Math.random() - 0.5) * 2.6 : (Math.random() - 0.5) * 0.8;
      this.canvas.style.transform = `scale(1.06) translateX(${this.staticJumpX.toFixed(
        1
      )}px) rotate(${this.staticJumpRot.toFixed(2)}deg)`;
    }

    if (Math.random() < 0.22) {
      const y = Math.floor(Math.random() * CRT_CANVAS_H);
      ctx.fillStyle = 'rgba(235, 240, 245, 0.22)';
      ctx.fillRect(0, y, CRT_CANVAS_W, 2);
    }
  }

  private drawColorGlitch(ctx: CanvasRenderingContext2D, elapsed: number): void {
    const half = 380;
    const offsetX =
      elapsed < half
        ? Math.round((elapsed / half) * 18)
        : Math.round(18 - ((elapsed - half) / half) * 36);

    if (this.canvas) {
      this.canvas.style.transform = `scale(1.05) translateX(${offsetX}px)`;
    }

    ctx.fillStyle = '#0c0d10';
    ctx.fillRect(0, 0, CRT_CANVAS_W, CRT_CANVAS_H);

    const topH = Math.round(CRT_CANVAS_H * 0.67);
    const midH = Math.round(CRT_CANVAS_H * 0.1);
    const botH = CRT_CANVAS_H - topH - midH;
    const barW = CRT_CANVAS_W / 7;

    for (let i = 0; i < 7; i += 1) {
      ctx.fillStyle = SMPTE_TOP[i]!;
      ctx.fillRect(i * barW, 0, Math.ceil(barW), topH);

      ctx.fillStyle = SMPTE_MID[i]!;
      ctx.fillRect(i * barW, topH, Math.ceil(barW), midH);
    }

    const botWidths = [0.18, 0.18, 0.18, 0.46];
    let bx = 0;
    for (let i = 0; i < 4; i += 1) {
      const w = CRT_CANVAS_W * botWidths[i]!;
      ctx.fillStyle = SMPTE_BOT[i]!;
      ctx.fillRect(bx, topH + midH, Math.ceil(w), botH);
      bx += w;
    }

    const tearY = Math.floor(((elapsed * 0.25) % 1) * (CRT_CANVAS_H - 10));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.fillRect(0, tearY, CRT_CANVAS_W, 4);
  }

  private drawAiSmile(
    ctx: CanvasRenderingContext2D,
    now: number,
    elapsed: number
  ): void {
    const jitter = Math.random() < 0.1 ? (Math.random() - 0.5) * 3.5 : 0;
    if (this.canvas) {
      this.canvas.style.transform = `scale(1.045) translateX(${jitter.toFixed(1)}px)`;
    }

    ctx.fillStyle = '#060708';
    ctx.fillRect(0, 0, CRT_CANVAS_W, CRT_CANVAS_H);

    const grad = ctx.createRadialGradient(
      CRT_CANVAS_W / 2,
      CRT_CANVAS_H / 2,
      6,
      CRT_CANVAS_W / 2,
      CRT_CANVAS_H / 2,
      CRT_CANVAS_W * 0.65
    );
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.05)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0.55)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, CRT_CANVAS_W, CRT_CANVAS_H);

    const phosphor = this.running ? '#b5e8c8' : '#e6eaef';
    ctx.strokeStyle = phosphor;
    ctx.fillStyle = phosphor;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = this.running
      ? 'rgba(132, 204, 158, 0.6)'
      : 'rgba(230, 234, 239, 0.45)';
    ctx.shadowBlur = 4;

    const phase = elapsed % 4200;
    const isBlinking = phase > 900 && phase < 1060;
    const isHappySquint = phase > 1800 && phase < 2850;
    const glanceX =
      phase > 3050 && phase < 3700 ? Math.sin((phase - 3050) / 140) * 3 : 0;
    const bounceY = Math.sin(now / 360) * 0.8;

    const leftEyeX = CRT_CANVAS_W * 0.34 + glanceX;
    const rightEyeX = CRT_CANVAS_W * 0.66 + glanceX;
    const eyeY = CRT_CANVAS_H * 0.38 + bounceY;

    if (isBlinking) {
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(leftEyeX - 5, eyeY);
      ctx.lineTo(leftEyeX + 5, eyeY);
      ctx.moveTo(rightEyeX - 5, eyeY);
      ctx.lineTo(rightEyeX + 5, eyeY);
      ctx.stroke();
    } else if (isHappySquint) {
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.arc(leftEyeX, eyeY + 2, 5.5, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(rightEyeX, eyeY + 2, 5.5, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    } else {
      const eyeW = 6;
      const eyeH = 9;
      ctx.beginPath();
      ctx.roundRect(leftEyeX - eyeW / 2, eyeY - eyeH / 2, eyeW, eyeH, 3);
      ctx.roundRect(rightEyeX - eyeW / 2, eyeY - eyeH / 2, eyeW, eyeH, 3);
      ctx.fill();
    }

    const mouthX = CRT_CANVAS_W * 0.5 + glanceX * 0.5;
    const mouthY = CRT_CANVAS_H * 0.58 + bounceY;
    const smileRadius = isHappySquint ? 12 : 10.5;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.arc(mouthX, mouthY - 2, smileRadius, 0.2 * Math.PI, 0.8 * Math.PI);
    ctx.stroke();

    ctx.shadowBlur = 0;

    ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
    for (let y = 0; y < CRT_CANVAS_H; y += 3) {
      ctx.fillRect(0, y, CRT_CANVAS_W, 1);
    }
  }
}

function randomRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}
