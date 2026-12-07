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