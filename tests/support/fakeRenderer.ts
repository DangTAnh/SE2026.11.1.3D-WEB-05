/**
 * Reusable `RendererPort` test double for UI and perf tests.
 *
 * Starts no canvas and imports no DOM or `three` code, so consumers can be
 * tested without a GPU. Every call is recorded: a test can assert ordering and
 * arguments, not just the final status.
 */
import type { ActualBackend, BackendPreference } from '../../src/core/types/backend.ts';
import type { CameraPreset, FrameCapture, VisualCapabilities, VisualEffectsState } from '../../src/core/types/visual.ts';
import { cloneConfig, type LabConfig } from '../../src/presets/preset.ts';
import type { RendererPort, RendererStatus, RendererTarget } from '../../src/core/renderer/RendererPort.ts';

export type RendererCall =
  | { readonly type: 'init'; readonly target: RendererTarget }
  | { readonly type: 'applyConfig'; readonly config: Readonly<LabConfig> }
  | { readonly type: 'applyVisualEffects'; readonly fx: Readonly<VisualEffectsState> }
  | { readonly type: 'setCameraPreset'; readonly preset: CameraPreset }
  | { readonly type: 'getVisualCapabilities' }
  | { readonly type: 'capturePng' }
  | { readonly type: 'start' }
  | { readonly type: 'pause' }
  | { readonly type: 'reset' }
  | { readonly type: 'getStatus' }
  | { readonly type: 'dispose' };

export interface FakeRendererOptions {
  /** Backend the user asked for. Defaults to `auto`. */
  readonly requested?: BackendPreference;
  /** Backend the fake engine resolves to. Defaults to `unavailable`. */
  readonly actual?: ActualBackend;
  readonly running?: boolean;
  /** Defaults to `actual !== 'unavailable'`. */
  readonly gpuTimingAvailable?: boolean;
  readonly measurementAgeMs?: number | null;
  readonly fps?: number | null;
  readonly gpuTimeMs?: number | null;
  /** Advertises `getVisualCapabilities` only when provided, like an adapter that omits it. */
  readonly visualCapabilities?: VisualCapabilities;
  /** Advertises `capturePng` only when true. */
  readonly pngCapture?: boolean;
}

export class FakeRenderer implements RendererPort {
  readonly calls: RendererCall[] = [];
  /** Present only when the options advertise the capability, so the session fallback is testable. */
  getVisualCapabilities?: () => VisualCapabilities;
  capturePng?: () => Promise<FrameCapture>;

  #status: RendererStatus;
  #lastConfig: Readonly<LabConfig> | null = null;
  #lastVisualEffects: Readonly<VisualEffectsState> | null = null;
  #lastCameraPreset: CameraPreset | null = null;
  #disposed = false;

  constructor(options: FakeRendererOptions = {}) {
    const actual = options.actual ?? 'unavailable';
    const gpuTimingAvailable = options.gpuTimingAvailable ?? actual !== 'unavailable';
    this.#status = {
      requested: options.requested ?? 'auto',
      actual,
      running: options.running ?? false,
      gpuTimingAvailable,
      measurementAgeMs: options.measurementAgeMs === undefined
        ? gpuTimingAvailable ? 0 : null
        : options.measurementAgeMs,
      fps: options.fps ?? null,
      gpuTimeMs: options.gpuTimeMs ?? null,
    };
    if (options.visualCapabilities) {
      const capabilities = options.visualCapabilities;
      this.getVisualCapabilities = () => {
        this.calls.push({ type: 'getVisualCapabilities' });
        return capabilities;
      };
    }
    if (options.pngCapture) {
      this.capturePng = () => {
        this.calls.push({ type: 'capturePng' });
        return Promise.resolve({ bytes: new Uint8Array([137, 80, 78, 71]), width: 1, height: 1 });
      };
    }
  }

  get lastConfig(): Readonly<LabConfig> | null {
    return this.#lastConfig;
  }

  get lastVisualEffects(): Readonly<VisualEffectsState> | null {
    return this.#lastVisualEffects;
  }

  get lastCameraPreset(): CameraPreset | null {
    return this.#lastCameraPreset;
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  /** Updates the fake's authoritative status for browser transition tests. */
  setStatus(patch: Partial<RendererStatus>): void {
    this.#status = { ...this.#status, ...patch };
  }

  async init(target: RendererTarget): Promise<ActualBackend> {
    this.calls.push({ type: 'init', target });
    return this.#status.actual;
  }

  applyConfig(config: Readonly<LabConfig>): void {
    this.calls.push({ type: 'applyConfig', config: cloneConfig(config) });
    this.#lastConfig = cloneConfig(config);
  }

  applyVisualEffects(fx: Readonly<VisualEffectsState>): void {
    const snapshot = { ...fx };
    this.calls.push({ type: 'applyVisualEffects', fx: snapshot });
    this.#lastVisualEffects = snapshot;
  }

  setCameraPreset(preset: CameraPreset): void {
    this.calls.push({ type: 'setCameraPreset', preset });
    this.#lastCameraPreset = preset;
  }

  start(): void {
    this.calls.push({ type: 'start' });
    this.#status = { ...this.#status, running: true };
  }

  pause(): void {
    this.calls.push({ type: 'pause' });
    this.#status = {
      ...this.#status,
      running: false,
      gpuTimingAvailable: false,
      measurementAgeMs: null,
      gpuTimeMs: null,
    };
  }

  reset(): void {
    this.calls.push({ type: 'reset' });
    this.#lastConfig = null;
    this.#status = {
      ...this.#status,
      gpuTimingAvailable: false,
      measurementAgeMs: null,
      gpuTimeMs: null,
    };
  }

  getStatus(): RendererStatus {
    this.calls.push({ type: 'getStatus' });
    return { ...this.#status };
  }

  dispose(): void {
    this.calls.push({ type: 'dispose' });
    if (this.#disposed) return;
    this.#disposed = true;
    this.#status = {
      ...this.#status,
      running: false,
      gpuTimingAvailable: false,
      measurementAgeMs: null,
      gpuTimeMs: null,
    };
  }
}
