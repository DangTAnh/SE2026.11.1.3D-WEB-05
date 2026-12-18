/**
 * Pure view-state rules for the adapter's visual effects and camera presets
 * (#137). No `three`, no DOM: the adapter and unit tests share these rules.
 */
import {
  DEFAULT_VISUAL_EFFECTS,
  type CameraPreset,
  type ColorMode,
  type VisualEffectsState,
} from '../../core/types/visual.ts';

/** Inclusive ranges agreed in #135. Out-of-range values clamp; non-finite values keep the previous value. */
export const VISUAL_EFFECT_RANGES = Object.freeze({
  bloomStrength: [0, 3],
  bloomRadius: [0, 1],
  bloomThreshold: [0, 1],
  trailsDamping: [0.8, 0.98],
} as const);

const COLOR_MODES: readonly ColorMode[] = ['solid', 'velocity', 'age'];
export const CAMERA_PRESETS: readonly CameraPreset[] = ['orbit', 'top', 'side', 'closeup'];

type NumericEffect = keyof typeof VISUAL_EFFECT_RANGES;

function clampEffect(key: NumericEffect, value: unknown, previous: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return previous;
  const [min, max] = VISUAL_EFFECT_RANGES[key];
  return Math.min(max, Math.max(min, value));
}

/**
 * Returns a complete, valid state. The port contract says an adapter ignores
 * what it cannot apply instead of throwing, so unknown colour modes and
 * non-finite numbers keep the previous value and booleans must be `true`.
 */
export function sanitizeVisualEffects(
  fx: Readonly<VisualEffectsState>,
  previous: Readonly<VisualEffectsState> = DEFAULT_VISUAL_EFFECTS,
): VisualEffectsState {
  return {
    bloomEnabled: fx.bloomEnabled === true,
    bloomStrength: clampEffect('bloomStrength', fx.bloomStrength, previous.bloomStrength),
    bloomRadius: clampEffect('bloomRadius', fx.bloomRadius, previous.bloomRadius),
    bloomThreshold: clampEffect('bloomThreshold', fx.bloomThreshold, previous.bloomThreshold),
    trailsEnabled: fx.trailsEnabled === true,
    trailsDamping: clampEffect('trailsDamping', fx.trailsDamping, previous.trailsDamping),
    colorMode: COLOR_MODES.includes(fx.colorMode) ? fx.colorMode : previous.colorMode,
  };
}

/** True when any post-processing pass is needed; otherwise the adapter renders directly. */
export function needsPostProcessing(fx: Readonly<VisualEffectsState>): boolean {
  return fx.bloomEnabled || fx.trailsEnabled;
}

/** Pass topology. A change rebuilds the pipeline; uniform-only edits do not. */
export function postProcessingKey(fx: Readonly<VisualEffectsState>): string {
  return `${fx.bloomEnabled ? 'bloom' : ''}|${fx.trailsEnabled ? 'trails' : ''}`;
}

/**
 * Frames for an after-image to converge on a still scene. Each frame keeps
 * `damping` of the previous history, so after `n` frames the stale residue is
 * `damping^n`; stop once it is below one 8-bit step.
 */
export function trailSettleFrames(damping: number): number {
  const [min, max] = VISUAL_EFFECT_RANGES.trailsDamping;
  const d = Math.min(max, Math.max(min, damping));
  return Math.ceil(Math.log(1 / 255) / Math.log(d)) + 1;
}

export interface CameraPose {
  /** Unit direction from the orbit target to the camera. */
  direction: readonly [number, number, number];
  /** Distance from the orbit target. */
  distance: number;
}

/** Same bounds the adapter gives OrbitControls. */
export const CAMERA_MIN_DISTANCE = 5;
export const CAMERA_MAX_DISTANCE = 500;

function normalize(x: number, y: number, z: number): readonly [number, number, number] {
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
}

/**
 * Target pose for a named view around the origin, at the configured
 * `camera.distance` (close-up uses 40% of it). The top view stays a hair off
 * the pole so OrbitControls keeps a defined azimuth.
 */
export function cameraPresetPose(preset: CameraPreset, configuredDistance: number): CameraPose {
  const base = Number.isFinite(configuredDistance) ? configuredDistance : 40;
  const clampDistance = (value: number): number => Math.min(CAMERA_MAX_DISTANCE, Math.max(CAMERA_MIN_DISTANCE, value));
  switch (preset) {
    case 'top': return { direction: normalize(0, 1, 1e-3), distance: clampDistance(base) };
    case 'side': return { direction: [1, 0, 0], distance: clampDistance(base) };
    case 'closeup': return { direction: normalize(0.35, 0.25, 1), distance: clampDistance(base * 0.4) };
    case 'orbit':
    default: return { direction: [0, 0, 1], distance: clampDistance(base) };
  }
}

export function isCameraPreset(value: unknown): value is CameraPreset {
  return typeof value === 'string' && (CAMERA_PRESETS as readonly string[]).includes(value);
}

/** Camera transition length; ease-in-out so the move starts and lands softly. */
export const CAMERA_TRANSITION_MS = 700;

export function easeInOutCubic(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}
