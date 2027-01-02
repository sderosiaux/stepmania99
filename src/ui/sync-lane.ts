import { THEME } from '../render/theme';
import { TIMING_WINDOWS } from '../types';
import { fitCanvas } from './dom';

// ============================================================================
// One lane, one fixed receptor, arrows scrolling onto it: the eyes-open half of
// both sync screens. Calibration feeds it a metronome, Sync song the song's
// own beat grid. Both pass times taken from the gameplay clock, ahead by what
// the screen takes, so what lines up here lines up in a song.
//
// One lane instead of four: nothing to read, the eyes stay on the receptor and
// a 22.5 ms gap is a few pixels that can be seen.
// ============================================================================

/** Arrow silhouette pointing up, in a unit box (matches render/playfield.ts) */
const ARROW_POINTS: readonly [number, number][] = [
  [0, -0.5],
  [0.5, -0.02],
  [0.5, 0.16],
  [0.36, 0.16],
  [0.15, -0.05],
  [0.15, 0.5],
  [-0.15, 0.5],
  [-0.15, -0.05],
  [-0.36, 0.16],
  [-0.5, 0.16],
  [-0.5, -0.02],
];

/** An arrow stays drawn this long after its beat, fading out */
export const LANE_PAST_MS = 220;
/** Further ahead than the tallest lane shows at the slowest speed */
export const LANE_AHEAD_MS = 1500;

/** Crisp speed (280–440 px/s) so 22.5 ms is 6–10 px, easy to read on a single fixed lane */
export const lanePxPerSec = (cmod: number): number => Math.max(280, Math.min(440, cmod * 0.5));

export interface SyncLaneFrame {
  /** ms until each arrow reaches the receptor, negative once it has passed. Arrows off the canvas are skipped */
  arrows: readonly number[];
  pxPerSec: number;
  /** 0..1 burst on the receptor: the beat in calibration, a hit in Sync song */
  flash: number;
  /** Color of that burst. Null: cyan */
  glow: string | null;
  /** Where the last tap landed: ms off its beat (late > 0), drawn as a line that far from the receptor */
  tap: { offset: number; color: string; alpha: number } | null;
}

function upArrow(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number): void {
  ctx.beginPath();
  ARROW_POINTS.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(cx + x * size, cy + y * size) : ctx.lineTo(cx + x * size, cy + y * size)));
  ctx.closePath();
}

export function drawSyncLane(canvas: HTMLCanvasElement, frame: SyncLaneFrame): void {
  const { ctx, w, h } = fitCanvas(canvas);
  const { flash, pxPerSec } = frame;
  const receptorY = Math.round(h * 0.28);
  const arrowSize = Math.min(48, Math.max(34, h * 0.2));
  const cx = Math.round(w / 2);
  const laneW = Math.min(w - 12, arrowSize * 3.1);
  const left = cx - laneW / 2;
  const marvHalfPx = (TIMING_WINDOWS.marvelous / 1000) * pxPerSec;

  // Lane backdrop
  ctx.fillStyle = 'rgba(8, 6, 26, 0.78)';
  ctx.fillRect(left, 0, laneW, h);
  ctx.strokeStyle = 'rgba(160, 140, 255, 0.3)';
  ctx.lineWidth = 1;
  ctx.strokeRect(left + 0.5, 0.5, laneW - 1, h - 1);

  // ±22.5 ms Marvelous zone around the receptor line
  ctx.fillStyle = 'rgba(34, 231, 255, 0.1)';
  ctx.fillRect(left + 1, receptorY - marvHalfPx, laneW - 2, marvHalfPx * 2);
  ctx.font = '600 10px "Chakra Petch", system-ui, sans-serif';
  ctx.fillStyle = 'rgba(159, 245, 255, 0.55)';
  ctx.textAlign = 'right';
  ctx.fillText(`±${TIMING_WINDOWS.marvelous} ms`, left + laneW - 6, receptorY - marvHalfPx - 4);

  if (flash > 0.04) {
    ctx.fillStyle = `rgba(220, 252, 255, ${flash * 0.32})`;
    ctx.fillRect(left + 1, receptorY - marvHalfPx, laneW - 2, marvHalfPx * 2);
    ctx.fillStyle = `rgba(255, 255, 255, ${flash * 0.85})`;
    ctx.fillRect(left + 1, receptorY - 1.5, laneW - 2, 3);
  }

  // Center target hairline
  ctx.strokeStyle = flash > 0.15 ? '#ffffff' : 'rgba(255, 255, 255, 0.38)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(left, receptorY);
  ctx.lineTo(left + laneW, receptorY);
  ctx.stroke();

  // Fixed receptor
  if (flash > 0.05) {
    ctx.save();
    ctx.globalAlpha = flash * 0.55;
    ctx.fillStyle = frame.glow ?? THEME.accent.cyan;
    ctx.beginPath();
    ctx.arc(cx, receptorY, arrowSize * (0.52 + (1 - flash) * 0.4), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  upArrow(ctx, cx, receptorY, arrowSize * (1 - 0.05 * flash));
  ctx.fillStyle = `rgba(255, 255, 255, ${0.05 + flash * 0.35})`;
  ctx.fill();
  ctx.strokeStyle = flash > 0.25 ? '#ffffff' : THEME.accent.cyan;
  ctx.lineWidth = 2 + flash * 2;
  ctx.stroke();

  // Approaching arrows, each with a tick past its edges so center-vs-line error is obvious
  for (const dtMs of frame.arrows) {
    const y = receptorY + (dtMs / 1000) * pxPerSec;
    if (y > h + arrowSize || y < -arrowSize) continue;
    const alpha = dtMs < 0 ? Math.max(0, 1 + dtMs / 160) : 1;
    if (alpha <= 0.02) continue;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx - arrowSize * 0.82, y);
    ctx.lineTo(cx + arrowSize * 0.82, y);
    ctx.stroke();
    upArrow(ctx, cx, y, arrowSize * 0.94);
    ctx.fillStyle = THEME.quant[4]!;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  // Tap marker: an early press sits below the receptor, where its arrow still was
  if (frame.tap && frame.tap.alpha > 0) {
    const tapY = receptorY - (frame.tap.offset / 1000) * pxPerSec;
    if (tapY >= 4 && tapY <= h - 4) {
      ctx.save();
      ctx.globalAlpha = frame.tap.alpha;
      ctx.strokeStyle = frame.tap.color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(left + 6, tapY);
      ctx.lineTo(left + laneW - 6, tapY);
      ctx.stroke();
      ctx.restore();
    }
  }
}
