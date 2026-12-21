/**
 * Runtime view state for Studio visual effects and camera presets.
 *
 * Leaf module (`docs/architecture.md` §2 rule 1): imports nothing, no `three`,
 * no DOM. These values are view state, not simulation config — they never enter
 * `LabConfig`, the Preset v2 schema or `configHash`.
 */

export type ColorMode = 'solid' | 'velocity' | 'age';

export interface VisualEffectsState {
  bloomEnabled: boolean;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  trailsEnabled: boolean;
  trailsDamping: number;
  colorMode: ColorMode;
}

/** Frozen defaults. Bloom and trails start off, so the plain path costs no post-processing. */
export const DEFAULT_VISUAL_EFFECTS: Readonly<VisualEffectsState> = Object.freeze({
  bloomEnabled: false,
  bloomStrength: 1,
  bloomRadius: 0.4,
  bloomThreshold: 0.1,
  trailsEnabled: false,
  trailsDamping: 0.92,
  colorMode: 'solid',
});

export type CameraPreset = 'orbit' | 'top' | 'side' | 'closeup';

export const CAMERA_PRESETS: readonly CameraPreset[] = Object.freeze(['orbit', 'top', 'side', 'closeup']);
/** Restore Defaults returns the camera here; Reset leaves it unchanged. */
export const DEFAULT_CAMERA_PRESET: CameraPreset = 'orbit';

/**
 * What the running backend can actually do, not what it was asked to do.
 * An adapter reports `false`/empty for anything it could not enable on its
 * current backend; the session returns the empty set while no renderer runs.
 */
export interface VisualCapabilities {
  bloom: boolean;
  trails: boolean;
  colorModes: readonly ColorMode[];
  cameraPresets: readonly CameraPreset[];
  pngCapture: boolean;
}

export const EMPTY_VISUAL_CAPABILITIES: Readonly<VisualCapabilities> = Object.freeze({
  bloom: false,
  trails: false,
  colorModes: Object.freeze([]) as readonly ColorMode[],
  cameraPresets: Object.freeze([]) as readonly CameraPreset[],
  pngCapture: false,
});

export interface VisualEffectRange {
  min: number;
  max: number;
  step: number;
}

/**
 * Control ranges shared by the UI and the adapter. A value outside its range is
 * a caller bug, not something an adapter clamps: the UI is the only writer.
 */
export const VISUAL_EFFECT_RANGES: Readonly<Record<
  'bloomStrength' | 'bloomRadius' | 'bloomThreshold' | 'trailsDamping',
  VisualEffectRange
>> = Object.freeze({
  bloomStrength: Object.freeze({ min: 0, max: 3, step: 0.05 }),
  bloomRadius: Object.freeze({ min: 0, max: 1, step: 0.01 }),
  bloomThreshold: Object.freeze({ min: 0, max: 1, step: 0.01 }),
  trailsDamping: Object.freeze({ min: 0.8, max: 0.98, step: 0.01 }),
});

/** One encoded PNG frame at drawing-buffer size. Bytes stay DOM-free for `src/core`. */
export interface FrameCapture {
  bytes: Uint8Array;
  width: number;
  height: number;
}

/** Why a frame capture produced no image; `cancelled` is not an error the UI reports. */
export type FrameCaptureFailure = 'cancelled' | 'unsupported' | 'unavailable';

export class FrameCaptureError extends Error {
  readonly reason: FrameCaptureFailure;

  constructor(reason: FrameCaptureFailure) {
    super(`Frame capture ${reason}`);
    this.name = 'FrameCaptureError';
    this.reason = reason;
  }
}