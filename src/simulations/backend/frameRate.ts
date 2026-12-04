const FPS_WINDOW_MS = 500;

/** Measures the cadence of CPU-side frame submissions on a monotonic clock. */
export class FrameRate {
  #windowStart: number | null = null;
  #frames = 0;
  #sample: { fps: number; at: number } | null = null;

  recordFrame(frameTime: number, submittedAt: number): void {
    if (this.#windowStart === null) {
      this.#windowStart = frameTime;
      return;
    }
    this.#frames += 1;
    const elapsed = frameTime - this.#windowStart;
    if (elapsed < FPS_WINDOW_MS) return;
    this.#sample = { fps: this.#frames * 1000 / elapsed, at: submittedAt };
    this.#windowStart = frameTime;
    this.#frames = 0;
  }

  status(now: number): { fps: number | null; fpsAgeMs: number | null } {
    return this.#sample
      ? { fps: this.#sample.fps, fpsAgeMs: now - this.#sample.at }
      : { fps: null, fpsAgeMs: null };
  }

  invalidate(): void {
    this.#sample = null;
    this.#windowStart = null;
    this.#frames = 0;
  }
}
