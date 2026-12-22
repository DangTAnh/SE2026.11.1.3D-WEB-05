import { describe, expect, it } from 'vitest';
import { DEFAULT_VISUAL_EFFECTS } from '../../src/core/types/visual.ts';
import {
  cameraPresetPose,
  easeInOutCubic,
  isCameraPreset,
  needsPostProcessing,
  postProcessingKey,
  sanitizeVisualEffects,
  trailSettleFrames,
} from '../../src/simulations/backend/visualEffects.ts';

describe('visual effects rules (#137)', () => {
  it('keeps valid state unchanged and returns a copy', () => {
    const state = { ...DEFAULT_VISUAL_EFFECTS, bloomEnabled: true, colorMode: 'age' as const };
    const sanitized = sanitizeVisualEffects(state);
    expect(sanitized).toEqual(state);
    expect(sanitized).not.toBe(state);
  });

  it('keeps the previous number when a caller violates the shared ranges', () => {
    const previous = { ...DEFAULT_VISUAL_EFFECTS, bloomStrength: 2, bloomRadius: 0.5, bloomThreshold: 0.6, trailsDamping: 0.9 };
    expect(sanitizeVisualEffects({
      ...DEFAULT_VISUAL_EFFECTS, bloomStrength: 9, bloomRadius: -1, bloomThreshold: 2, trailsDamping: 0.1,
    }, previous)).toMatchObject({ bloomStrength: 2, bloomRadius: 0.5, bloomThreshold: 0.6, trailsDamping: 0.9 });
    expect(sanitizeVisualEffects({ ...DEFAULT_VISUAL_EFFECTS, trailsDamping: 0.95 }, previous).trailsDamping).toBe(0.95);
  });

  it('keeps the previous value for non-finite numbers and unknown colour modes, and only accepts true booleans', () => {
    const previous = { ...DEFAULT_VISUAL_EFFECTS, bloomStrength: 2, colorMode: 'velocity' as const };
    const sanitized = sanitizeVisualEffects({
      ...DEFAULT_VISUAL_EFFECTS,
      bloomStrength: Number.NaN,
      bloomRadius: Number.POSITIVE_INFINITY,
      colorMode: 'toString' as 'solid',
      bloomEnabled: 'yes' as unknown as boolean,
    }, previous);
    expect(sanitized).toMatchObject({ bloomStrength: 2, bloomRadius: previous.bloomRadius, colorMode: 'velocity', bloomEnabled: false });
  });

  it('needs post-processing only for bloom or trails, keyed by pass topology', () => {
    expect(needsPostProcessing(DEFAULT_VISUAL_EFFECTS)).toBe(false);
    expect(needsPostProcessing({ ...DEFAULT_VISUAL_EFFECTS, colorMode: 'age' })).toBe(false);
    expect(needsPostProcessing({ ...DEFAULT_VISUAL_EFFECTS, trailsEnabled: true })).toBe(true);
    const bloom = { ...DEFAULT_VISUAL_EFFECTS, bloomEnabled: true };
    expect(postProcessingKey(bloom)).toBe(postProcessingKey({ ...bloom, bloomStrength: 2.5 }));
    expect(postProcessingKey(bloom)).not.toBe(postProcessingKey({ ...bloom, trailsEnabled: true }));
  });

  it('settles trails once the residue is below one 8-bit step', () => {
    for (const damping of [0.8, 0.92, 0.98]) {
      const frames = trailSettleFrames(damping);
      expect(Math.pow(damping, frames - 1)).toBeLessThan(1 / 255);
      expect(Math.pow(damping, frames - 2)).toBeGreaterThanOrEqual(1 / 255);
    }
    expect(trailSettleFrames(0.999)).toBe(trailSettleFrames(0.98));
  });

  it('places presets around the origin at the configured distance within the orbit bounds', () => {
    expect(cameraPresetPose('orbit', 30)).toEqual({ direction: [0, 0, 1], distance: 30 });
    expect(cameraPresetPose('side', 30)).toEqual({ direction: [1, 0, 0], distance: 30 });
    const top = cameraPresetPose('top', 30);
    expect(top.direction[1]).toBeCloseTo(1, 5);
    expect(top.direction[2]).toBeGreaterThan(0);
    const closeup = cameraPresetPose('closeup', 30);
    expect(closeup.distance).toBe(12);
    expect(Math.hypot(...closeup.direction)).toBeCloseTo(1, 10);
    expect(cameraPresetPose('closeup', 6).distance).toBe(5);
    expect(cameraPresetPose('orbit', 900).distance).toBe(500);
    expect(isCameraPreset('top')).toBe(true);
    expect(isCameraPreset('front')).toBe(false);
  });

  it('eases from 0 to 1 without overshoot', () => {
    expect(easeInOutCubic(-1)).toBe(0);
    expect(easeInOutCubic(0.5)).toBe(0.5);
    expect(easeInOutCubic(2)).toBe(1);
    let last = 0;
    for (let t = 0; t <= 1; t += 0.05) {
      const value = easeInOutCubic(t);
      expect(value).toBeGreaterThanOrEqual(last);
      last = value;
    }
  });
});
