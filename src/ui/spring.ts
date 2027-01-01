/** A damped spring pulled back to 0, solved exactly over each step: the same path at 60 and 240 Hz, and no `dt` can blow it up */
export class Spring {
  x = 0;
  v = 0;
  private readonly decay: number;
  private readonly turn: number;

  /** `hz`: undamped frequency. `damping`, under 1: how little it overshoots */
  constructor(hz: number, damping: number) {
    const w = 2 * Math.PI * hz;
    this.decay = damping * w;
    this.turn = w * Math.sqrt(1 - damping * damping);
  }

  step(dt: number): void {
    const { x, v, decay, turn } = this;
    const e = Math.exp(-decay * dt);
    const c = Math.cos(turn * dt);
    const s = Math.sin(turn * dt) / turn;
    this.x = e * (x * c + (v + decay * x) * s);
    this.v = e * (v * c - (decay * v + (decay * decay + turn * turn) * x) * s);
    // Rest exactly, or it would keep the frame busy with 1e-300s
    if (Math.abs(this.x) < 1e-6 && Math.abs(this.v) < 1e-5) this.settle();
  }

  settle(): void {
    this.x = this.v = 0;
  }
}
