/**
 * Contract test for RendererPort, driven by a test double.
 *
 * The point is not to test the fake: it is to prove that the UI and the perf
 * collector can be written against the interface alone, and that `actual`
 * comes from the engine rather than from what was requested.
 */
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG } from '../../src/presets/preset.ts';
import { configHash } from '../../src/core/measurement/configHash.ts';
import { DEFAULT_VISUAL_EFFECTS, type VisualCapabilities } from '../../src/core/types/visual.ts';
import type { RendererPort, RendererTarget } from '../../src/core/renderer/RendererPort.ts';
import { FakeRenderer } from '../support/fakeRenderer.ts';

const TARGET: RendererTarget = { width: 800, height: 600, pixelRatio: 1 };

test('Studio edits record independent view snapshots without changing the preset or GPU status', () => {
  const fake = new FakeRenderer({ actual: 'webgl2', running: true, gpuTimingAvailable: false });
  const port: RendererPort = fake;
  port.applyConfig(DEFAULT_CONFIG);
  const before = port.getStatus();
  const start = fake.calls.length;
  const effects = { ...DEFAULT_VISUAL_EFFECTS, bloomEnabled: true, colorMode: 'velocity' as const };
  port.applyVisualEffects?.(effects);
  port.setCameraPreset?.('top');
  effects.bloomEnabled = false;
  effects.trailsEnabled = true;
  port.applyVisualEffects?.(effects);
  port.setCameraPreset?.('closeup');
  effects.trailsEnabled = false;

  const final = { ...DEFAULT_VISUAL_EFFECTS, trailsEnabled: true, colorMode: 'velocity' };
  assert.deepEqual(fake.calls.slice(start), [
    { type: 'applyVisualEffects', fx: { ...DEFAULT_VISUAL_EFFECTS, bloomEnabled: true, colorMode: 'velocity' } },
    { type: 'setCameraPreset', preset: 'top' },
    { type: 'applyVisualEffects', fx: final },
    { type: 'setCameraPreset', preset: 'closeup' },
  ]);
  assert.deepEqual(fake.lastVisualEffects, final);
  assert.equal(fake.lastCameraPreset, 'closeup');
  assert.deepEqual(fake.lastConfig, DEFAULT_CONFIG);
  assert.deepEqual(port.getStatus(), before);
});

test('fake: optional capabilities and PNG capture stay independent of config, configHash and status (#159)', async () => {
  const withoutOptional = new FakeRenderer({ actual: 'webgl2' });
  assert.equal(withoutOptional.getVisualCapabilities, undefined);
  assert.equal(withoutOptional.capturePng, undefined);

  const capabilities: VisualCapabilities = {
    bloom: true,
    trails: true,
    colorModes: ['solid', 'velocity', 'age'],
    cameraPresets: ['orbit', 'top', 'side', 'closeup'],
    pngCapture: true,
  };
  const fake = new FakeRenderer({
    actual: 'webgpu',
    running: true,
    gpuTimingAvailable: false,
    visualCapabilities: capabilities,
    pngCapture: true,
  });
  const port: RendererPort = fake;
  port.applyConfig(DEFAULT_CONFIG);
  const hashBefore = await configHash(DEFAULT_CONFIG);
  const statusBefore = port.getStatus();
  const start = fake.calls.length;

  assert.deepEqual(port.getVisualCapabilities?.(), capabilities);
  const capture = await port.capturePng?.();
  assert.equal(capture?.width, 1);
  assert.equal(capture?.height, 1);
  assert.ok(capture?.bytes instanceof Uint8Array);

  assert.deepEqual(fake.calls.slice(start), [
    { type: 'getVisualCapabilities' },
    { type: 'capturePng' },
  ]);
  assert.deepEqual(fake.lastConfig, DEFAULT_CONFIG);
  assert.equal(await configHash(fake.lastConfig!), hashBefore);
  assert.deepEqual(port.getStatus(), statusBefore);
});

test('port contract: init reports the backend the engine ran, not the requested one', async () => {
  const port: RendererPort = new FakeRenderer({ actual: 'webgl2' });

  const actual = await port.init(TARGET);

  assert.equal(actual, 'webgl2');
  assert.equal(port.getStatus().actual, 'webgl2');
  assert.equal(port.getStatus().requested, 'auto');
});

test('port contract: an unavailable backend never reports gpu timing', async () => {
  const port: RendererPort = new FakeRenderer({ actual: 'unavailable' });
  await port.init(TARGET);
  port.start();

  const status = port.getStatus();

  assert.equal(status.actual, 'unavailable');
  assert.equal(status.gpuTimingAvailable, false);
  assert.equal(status.measurementAgeMs, null);
  assert.equal(status.gpuTimeMs, null);
  assert.equal(status.fps, null);
});

test('port contract: applyConfig accepts the preset config unchanged and does not retain it after reset', async () => {
  const fake = new FakeRenderer({ actual: 'webgpu' });
  const port: RendererPort = fake;
  await port.init(TARGET);

  port.applyConfig({ ...DEFAULT_CONFIG, simulation: { ...DEFAULT_CONFIG.simulation, particleCount: 50000 } });
  assert.equal(fake.lastConfig?.simulation.particleCount, 50000);

  port.reset();
  assert.equal(fake.lastConfig, null);
});

test('fake: status is configurable and every call is recorded in order', async () => {
  const fake = new FakeRenderer({
    requested: 'webgl2',
    actual: 'webgpu',
    running: true,
    gpuTimingAvailable: true,
    measurementAgeMs: 0,
    fps: 60,
    gpuTimeMs: 2.5,
  });

  const status = fake.getStatus();
  assert.equal(status.requested, 'webgl2');
  assert.equal(status.actual, 'webgpu');
  assert.equal(status.running, true);
  assert.equal(status.gpuTimingAvailable, true);
  assert.equal(status.measurementAgeMs, 0);
  assert.equal(status.fps, 60);
  assert.equal(status.gpuTimeMs, 2.5);

  await fake.init(TARGET);
  fake.applyConfig(DEFAULT_CONFIG);
  fake.pause();
  fake.start();
  fake.reset();
  fake.dispose();
  fake.dispose();

  assert.deepEqual(
    fake.calls.map((call) => call.type),
    ['getStatus', 'init', 'applyConfig', 'pause', 'start', 'reset', 'dispose', 'dispose'],
  );
  assert.deepEqual(fake.calls[1], { type: 'init', target: TARGET });
  assert.deepEqual(fake.calls[2], { type: 'applyConfig', config: DEFAULT_CONFIG });
  assert.equal(fake.disposed, true);
});

test('fake: pause and reset clear the previous GPU timing sample', () => {
  const fake = new FakeRenderer({ actual: 'webgpu', running: true, gpuTimingAvailable: true,
    measurementAgeMs: 10, gpuTimeMs: 2.5 });

  fake.pause();
  assert.deepEqual(fake.getStatus(), {
    requested: 'auto', actual: 'webgpu', running: false,
    gpuTimingAvailable: false, measurementAgeMs: null, fps: null, gpuTimeMs: null,
  });

  fake.setStatus({ running: true, gpuTimingAvailable: true, measurementAgeMs: 5, gpuTimeMs: 3 });
  fake.reset();
  assert.deepEqual(fake.getStatus(), {
    requested: 'auto', actual: 'webgpu', running: true,
    gpuTimingAvailable: false, measurementAgeMs: null, fps: null, gpuTimeMs: null,
  });
});
