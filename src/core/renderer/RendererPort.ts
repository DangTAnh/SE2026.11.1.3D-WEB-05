/**
 * Contract every renderer implementation must satisfy.
 *
 * Two callers depend on this and nothing else:
 *  - `src/ui/` drives the simulation through it (start/pause/reset/applyConfig);
 *  - `src/perf/` reads measurements through `getStatus()`.
 *
 * Deliberately DOM-free and `three`-free: a canvas, an OffscreenCanvas or a
 * test double can all be passed as `RendererTarget`. This is what lets the UI
 * and the perf collector be tested without a GPU.
 */
import type { ActualBackend, BackendPreference } from '../types/backend.ts';
import type { LabConfig } from '../types/config.ts';
import type { CameraPreset, FrameCapture, VisualCapabilities, VisualEffectsState } from '../types/visual.ts';

/** GPU timing older than this is stale and must not be reported as available. */
export const MAX_GPU_MEASUREMENT_AGE_MS = 2_000;
/** FPS expires after four nominal 500 ms reporting windows. */
export const MAX_FPS_MEASUREMENT_AGE_MS = 2_000;

export interface RendererTarget {
  width: number;
  height: number;
  /** Device pixel ratio to render at, already clamped by the caller. */
  pixelRatio: number;
}

/**
 * Snapshot returned to the UI and the perf collector.
 *
 * `actual` is authoritative and comes from the engine after init; `requested`
 * is kept only so the UI can explain a fallback. `gpuTimeMs` is null whenever
 * `gpuTimingAvailable` is false — never 0. `measurementAgeMs` is the monotonic
 * age of the latest GPU timing measurement, or null when no sample exists.
 */
export interface RendererStatus {
  requested: BackendPreference;
  actual: ActualBackend;
  running: boolean;
  gpuTimingAvailable: boolean;
  measurementAgeMs: number | null;
  fps: number | null;
  /**
   * Monotonic age in milliseconds of the last valid FPS sample, independent
   * of GPU timing `measurementAgeMs`. The sample is timestamped after CPU-side
   * frame submission returns, without waiting for GPU frame completion.
   * `null` means there is no valid FPS sample. An omitted or `undefined` age
   * means freshness is unknown, and the UI does not display FPS as live.
   */
  fpsAgeMs?: number | null;
  gpuTimeMs: number | null;
}

export interface RendererPort {
  /**
   * Creates the backend and resolves with the backend actually in use.
   * Resolves with `unavailable` instead of throwing when neither backend can
   * start, so the UI can show a fallback state rather than a blank canvas.
   */
  init(target: RendererTarget): Promise<ActualBackend>;

  /** Updates the drawing buffer and projection when the host canvas changes size. */
  resize?(target: RendererTarget): void;

  /** Applies simulation parameters. Count changes rebuild and reseed particle buffers, so callers need not also reset. Safe to call while dragging. */
  applyConfig(config: Readonly<LabConfig>): void;

  /**
   * Applies runtime visual effects. Optional: a backend that cannot render an
   * effect ignores that field rather than throwing. Not simulation config, so it
   * never changes `configHash`.
   */
  applyVisualEffects?(fx: Readonly<VisualEffectsState>): void;

  /** Moves the camera to a named view preset. Optional for adapters without camera control. */
  setCameraPreset?(preset: CameraPreset): void;

  /**
   * Reports what this adapter can render on its current backend, including
   * after a fallback, replacement or runtime recovery. Optional: a port without
   * view features omits it, and `RendererSession` then reports the empty set.
   */
  getVisualCapabilities?(): VisualCapabilities;

  /**
   * Resolves with the PNG of the current frame, read after post-processing at
   * drawing-buffer size. Never steps the simulation: a paused renderer still
   * needs one redraw request. Repeated calls while one capture is pending
   * resolve with that same capture. The promise rejects with `FrameCaptureError`
   * (`cancelled`) when disposal, recovery or a replacement supersedes it, and
   * there is no internal timeout — a hidden tab produces no frame.
   */
  capturePng?(): Promise<FrameCapture>;

  start(): void;
  pause(): void;
  reset(): void;

  getStatus(): RendererStatus;

  /** Releases GPU resources. Subsequent calls are no-ops. */
  dispose(): void;
}
