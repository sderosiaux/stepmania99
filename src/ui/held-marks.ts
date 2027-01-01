import type { Held } from '../types';
import { heldStory } from '../core/held';
import { GRADE_COLOR } from '../render/theme';

/** One flag per grade where it went, its name beside it, on a time axis `w` px wide (`x`: song ms to px). A grade held to the end has none */
export function drawHeld(ctx: CanvasRenderingContext2D, held: Held, x: (ms: number) => number, w: number): void {
  ctx.font = '700 10px "Chakra Petch", system-ui, sans-serif';
  heldStory(held)
    .filter((h) => h.until !== Infinity)
    .forEach(({ grade, until }, row) => {
      const at = Math.round(x(until));
      ctx.fillStyle = GRADE_COLOR[grade];
      ctx.fillRect(at - 1, 0, 2, 9 + row * 10);
      // Each one under the last: two grades often go within a few arrows
      const right = at + 40 > w;
      ctx.textAlign = right ? 'right' : 'left';
      ctx.fillText(grade, right ? at - 4 : at + 4, 8 + row * 10);
    });
  ctx.textAlign = 'left';
}
