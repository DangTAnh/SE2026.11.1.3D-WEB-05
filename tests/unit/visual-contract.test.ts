/**
 * Contract checks for the runtime view-state module (Issue #159).
 *
 * These pin the values TV3/TV4 code against: control ranges, camera presets,
 * the empty capability set and the capture failure reasons. A drifted range or
 * a renamed failure reason is a contract break, not a preference.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  CAMERA_PRESETS,
  DEFAULT_CAMERA_PRESET,
  DEFAULT_VISUAL_EFFECTS,
  EMPTY_VISUAL_CAPABILITIES,
  FrameCaptureError,
  VISUAL_EFFECT_RANGES,
  type FrameCaptureFailure,
} from '../../src/core/types/visual.ts';

test('visual contract: effect ranges match the agreed table and contain every default', () => {
  assert.deepEqual({ ...VISUAL_EFFECT_RANGES.bloomStrength }, { min: 0, max: 3, step: 0.05 });
  assert.deepEqual({ ...VISUAL_EFFECT_RANGES.bloomRadius }, { min: 0, max: 1, step: 0.01 });
  assert.deepEqual({ ...VISUAL_EFFECT_RANGES.bloomThreshold }, { min: 0, max: 1, step: 0.01 });
  assert.deepEqual({ ...VISUAL_EFFECT_RANGES.trailsDamping }, { min: 0.8, max: 0.98, step: 0.01 });

  for (const field of ['bloomStrength', 'bloomRadius', 'bloomThreshold', 'trailsDamping'] as const) {
    const { min, max, step } = VISUAL_EFFECT_RANGES[field];
    const value = DEFAULT_VISUAL_EFFECTS[field];
    assert.ok(value >= min && value <= max, `${field} default ${value} is outside [${min}, ${max}]`);
    assert.ok(step > 0, `${field} step must be positive`);
  }
});

test('visual contract: camera presets are complete and the default is one of them', () => {
  assert.deepEqual([...CAMERA_PRESETS], ['orbit', 'top', 'side', 'closeup']);
  assert.ok(CAMERA_PRESETS.includes(DEFAULT_CAMERA_PRESET));
});

test('visual contract: the empty capability set reports nothing available', () => {
  assert.equal(EMPTY_VISUAL_CAPABILITIES.bloom, false);
  assert.equal(EMPTY_VISUAL_CAPABILITIES.trails, false);
  assert.equal(EMPTY_VISUAL_CAPABILITIES.pngCapture, false);
  assert.deepEqual([...EMPTY_VISUAL_CAPABILITIES.colorModes], []);
  assert.deepEqual([...EMPTY_VISUAL_CAPABILITIES.cameraPresets], []);
  assert.ok(Object.isFrozen(EMPTY_VISUAL_CAPABILITIES));
});

test('visual contract: capture failures carry a stable reason the UI can branch on', () => {
  const reasons: FrameCaptureFailure[] = ['cancelled', 'unsupported', 'unavailable'];
  for (const reason of reasons) {
    const error = new FrameCaptureError(reason);
    assert.ok(error instanceof Error);
    assert.equal(error.name, 'FrameCaptureError');
    assert.equal(error.reason, reason);
  }
});
