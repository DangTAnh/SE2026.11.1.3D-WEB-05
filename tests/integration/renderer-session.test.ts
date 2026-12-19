import { expect, test, vi } from 'vitest';
import { RendererSession } from '../../src/composition/rendererSession.ts';
import type { RendererCandidate } from '../../src/composition/backendSwitch.ts';
import { cloneConfig, DEFAULT_CONFIG, type LabConfig } from '../../src/presets/preset.ts';
import { FakeRenderer } from '../support/fakeRenderer.ts';
import type { ActualBackend } from '../../src/core/types/backend.ts';
import type { RendererTarget } from '../../src/core/renderer/RendererPort.ts';
import { DEFAULT_VISUAL_EFFECTS, type VisualCapabilities } from '../../src/core/types/visual.ts';

const target = { width: 800, height: 600, pixelRatio: 1 };
const resource = (port: FakeRenderer): RendererCandidate => ({ port, commit: vi.fn(), discard: vi.fn() });
class DeferredRenderer extends FakeRenderer {
  finish!: () => void;
  fail!: (error: Error) => void;
  resized: RendererTarget | null = null;
  initResult?: ActualBackend;
  resize(next: RendererTarget): void { this.resized = next; }
  override async init(): Promise<ActualBackend> {
    await new Promise<void>((resolve, reject) => { this.finish = resolve; this.fail = reject; });
    return this.initResult ?? this.getStatus().actual;
  }
}

class RecoveringRenderer extends FakeRenderer {
  override start(): void {
    this.calls.push({ type: 'start' });
    if (this.getStatus().actual !== 'unavailable') this.setStatus({ running: true });
  }
}

function makeHarness(ports: FakeRenderer[]) {
  const resources = ports.map(resource);
  const configs: LabConfig[] = [];
  const session = new RendererSession(DEFAULT_CONFIG, config => {
    configs.push({ ...config });
    const candidate = resources[configs.length - 1];
    if (!candidate) throw new Error('No test candidate');
    return candidate;
  });
  return { session, resources, configs };
}

test('successful switch commits a fresh candidate and preserves the full config and running intent', async () => {
  const old = new FakeRenderer({ actual: 'webgpu', requested: 'auto' });
  const next = new FakeRenderer({ actual: 'webgl2', requested: 'webgl2', gpuTimingAvailable: false });
  const { session, resources } = makeHarness([old, next]);
  await session.init(target);
  session.start();
  old.setStatus({ fps: 60, gpuTimingAvailable: true, gpuTimeMs: 3 });
  const config = { ...DEFAULT_CONFIG, mode: 'vortex' as const, simulation: { ...DEFAULT_CONFIG.simulation, particleCount: 32000, speed: 2.4, particleSize: 4.1 },
    modes: { ...DEFAULT_CONFIG.modes, vortex: { ...DEFAULT_CONFIG.modes.vortex, vortexStrength: 2.3 } },
    rendering: { ...DEFAULT_CONFIG.rendering, particleColor: '#ff8800' }, backendPreference: 'webgl2' as const };
  session.applyConfig(config);
  const result = await session.reinitialize();
  expect(result).toEqual({ outcome: 'applied', actual: 'webgl2', requested: 'webgl2', retainedPrevious: false });
  expect(next.lastConfig).toEqual(config);
  expect(old.disposed).toBe(true);
  expect(resources[1]!.commit).toHaveBeenCalledOnce();
  expect(session.getStatus()).toMatchObject({ actual: 'webgl2', running: true, fps: null, gpuTimeMs: null });
  expect(next.calls.filter(c => c.type === 'start')).toHaveLength(1);
  session.dispose();
});

test('pending initialization exposes no fabricated measurement age', async () => {
  const next = new DeferredRenderer({ actual: 'webgpu' });
  const { session } = makeHarness([next]);
  const task = session.init(target);

  expect(session.initializing).toBe(true);
  expect(session.getStatus()).toMatchObject({
    actual: 'unavailable', gpuTimingAvailable: false,
    measurementAgeMs: null, gpuTimeMs: null, fps: null,
  });

  next.finish();
  await task;
  session.dispose();
});
for (const failure of ['reject', 'unavailable', 'inconsistent-status'] as const) {
  test(`failed switch (${failure}) retains the live port/config/actual and disposes only the candidate`, async () => {
    const old = new FakeRenderer({ actual: 'webgpu', requested: 'auto' });
    const next = new DeferredRenderer({ actual: failure === 'unavailable' ? 'unavailable' : 'webgl2' });
    const { session, resources } = makeHarness([old, next]);
    await session.init(target);
    session.start();
    const config = { ...DEFAULT_CONFIG, simulation: { ...DEFAULT_CONFIG.simulation, speed: 2.4 }, backendPreference: 'webgl2' as const };
    session.applyConfig(config);
    const task = session.reinitialize();
    expect(old.disposed).toBe(false);
    expect(old.getStatus().running).toBe(true);
    expect(resources[1]!.commit).not.toHaveBeenCalled();
    if (failure === 'reject') next.fail(new Error('unavailable backend'));
    else {
      if (failure === 'inconsistent-status') {
        next.initResult = 'webgl2';
        next.setStatus({ actual: 'unavailable' });
      }
      next.finish();
    }
    expect(await task).toMatchObject({ outcome: 'failed', actual: 'webgpu', retainedPrevious: true });
    expect(session.getStatus()).toMatchObject({ actual: 'webgpu', requested: 'auto', running: true });
    expect(old.lastConfig).toEqual(config);
    expect(old.disposed).toBe(false);
    expect(next.disposed).toBe(true);
    expect(resources[1]!.discard).toHaveBeenCalledOnce();
    expect(resources[1]!.commit).not.toHaveBeenCalled();
    session.dispose();
  });
}

test('commit failure rolls back the pause boundary and resumes the retained port', async () => {
  const old = new FakeRenderer({ actual: 'webgpu' });
  const next = new FakeRenderer({ actual: 'webgl2' });
  const { session, resources } = makeHarness([old, next]);
  await session.init(target); session.start();
  resources[1]!.commit = () => { throw new Error('surface commit failed'); };
  expect(await session.reinitialize()).toMatchObject({ outcome: 'failed', actual: 'webgpu', retainedPrevious: true });
  expect(old.getStatus().running).toBe(true);
  expect(old.disposed).toBe(false);
  expect(next.disposed).toBe(true);
  session.dispose();
});

test('candidate does not start before readiness and old simulation pauses before candidate start', async () => {
  const old = new FakeRenderer({ actual: 'webgpu' });
  const next = new DeferredRenderer({ actual: 'webgl2' });
  const { session, resources } = makeHarness([old, next]);
  await session.init(target); session.start();
  const order: string[] = [];
  const oldPause = old.pause.bind(old), nextStart = next.start.bind(next);
  old.pause = () => { order.push('old.pause'); oldPause(); };
  next.start = () => { order.push('next.start'); nextStart(); };
  resources[1]!.commit = () => { order.push('commit'); };
  const task = session.reinitialize();
  expect(order).toEqual([]);
  expect(old.getStatus().running).toBe(true);
  next.finish(); await task;
  expect(order).toEqual(['old.pause', 'next.start', 'commit']);
  session.dispose();
});

test('requested is snapshotted per generation; only the latest candidate commits even when old completes last', async () => {
  const old = new FakeRenderer({ actual: 'webgpu' });
  const first = new DeferredRenderer({ actual: 'webgpu', requested: 'webgpu' });
  const last = new DeferredRenderer({ actual: 'webgl2', requested: 'webgl2' });
  const { session, resources, configs } = makeHarness([old, first, last]);
  await session.init(target);
  session.applyConfig({ ...DEFAULT_CONFIG, backendPreference: 'webgpu' });
  const firstTask = session.reinitialize();
  session.applyConfig({ ...DEFAULT_CONFIG, backendPreference: 'webgl2' });
  expect(session.getStatus().requested).toBe('webgpu');
  const lastTask = session.reinitialize();
  expect(first.disposed).toBe(true);
  session.applyConfig({ ...DEFAULT_CONFIG, backendPreference: 'auto', simulation: { ...DEFAULT_CONFIG.simulation, speed: 2.4 } });
  expect(session.getStatus().requested).toBe('webgl2');
  last.finish();
  expect(await lastTask).toMatchObject({ outcome: 'applied', actual: 'webgl2', requested: 'webgl2' });
  first.finish();
  expect(await firstTask).toMatchObject({ outcome: 'superseded' });
  expect(session.getStatus().requested).toBe('webgl2');
  expect(last.lastConfig).toMatchObject({ simulation: { speed: 2.4 }, backendPreference: 'webgl2' });
  expect(configs.map(c => c.backendPreference)).toEqual(['auto', 'webgpu', 'webgl2']);
  expect(resources[1]!.commit).not.toHaveBeenCalled();
  expect(first.calls.filter(c => c.type === 'dispose')).toHaveLength(1);
  session.dispose();
});

test('obsolete rejection neither rolls back nor clears the latest pending generation', async () => {
  const first = new DeferredRenderer({ actual: 'webgpu' });
  const last = new DeferredRenderer({ actual: 'webgl2' });
  const { session } = makeHarness([first, last]);
  const a = session.init(target);
  const b = session.reinitialize();
  first.fail(new Error('late failure'));
  await a;
  expect(session.initializing).toBe(true);
  last.finish();
  expect(await b).toMatchObject({ outcome: 'applied', actual: 'webgl2' });
  session.dispose();
});

test('initial unavailable followed by retry stays paused until an explicit start on an available backend', async () => {
  const none = new FakeRenderer({ actual: 'unavailable' });
  const ready = new FakeRenderer({ actual: 'webgl2' });
  const { session } = makeHarness([none, ready]);
  expect(await session.init(target)).toBe('unavailable');
  session.start(); // defensive no-op; main also guards the initial start
  expect(session.getStatus().running).toBe(false);
  expect(await session.reinitialize()).toMatchObject({ outcome: 'applied', actual: 'webgl2' });
  expect(session.getStatus().running).toBe(false);
  expect(ready.calls.filter(c => c.type === 'start')).toHaveLength(0);
  session.start();
  expect(session.getStatus().running).toBe(true);
  session.dispose();
});

test('a Play request during runtime recovery is retained by the session for the recovered or next renderer', async () => {
  const recovering = new RecoveringRenderer({ actual: 'webgpu', running: true });
  const next = new FakeRenderer({ actual: 'webgl2' });
  const { session } = makeHarness([recovering, next]);
  await session.init(target);
  session.pause();
  recovering.setStatus({ actual: 'unavailable', running: false });

  session.start();

  expect(session.getStatus()).toMatchObject({ actual: 'unavailable', running: false });
  expect(recovering.calls.filter(call => call.type === 'start')).toHaveLength(1);
  recovering.setStatus({ actual: 'webgpu', running: true });
  expect(session.getStatus()).toMatchObject({ actual: 'webgpu', running: true });

  session.applyConfig({ ...DEFAULT_CONFIG, backendPreference: 'webgl2' });
  expect(await session.reinitialize()).toMatchObject({ outcome: 'applied', actual: 'webgl2' });
  expect(session.getStatus()).toMatchObject({ actual: 'webgl2', running: true });
  expect(next.calls.filter(call => call.type === 'start')).toHaveLength(1);
  session.dispose();
});

for (const running of [false, true]) {
  test(`pause/resume intent (${running}) survives a switch and applies config/resize edits made during init`, async () => {
    const old = new FakeRenderer({ actual: 'webgpu' });
    const next = new DeferredRenderer({ actual: 'webgl2' });
    const { session } = makeHarness([old, next]);
    await session.init(target); session.start();
    const task = session.reinitialize();
    session.pause();
    if (running) session.start();
    session.applyConfig({ ...DEFAULT_CONFIG, simulation: { ...DEFAULT_CONFIG.simulation, speed: 2.4 } });
    session.resize({ ...target, width: 400 });
    next.finish(); await task;
    expect(session.getStatus().running).toBe(running);
    expect(next.lastConfig?.simulation.speed).toBe(2.4);
    expect(next.resized).toEqual({ ...target, width: 400 });
    session.dispose();
  });
}

test('dispose during a switch releases live and pending resources once and prevents late commit/start', async () => {
  const old = new FakeRenderer({ actual: 'webgpu' });
  const next = new DeferredRenderer({ actual: 'webgl2' });
  const { session, resources } = makeHarness([old, next]);
  await session.init(target); session.start();
  const task = session.reinitialize();
  session.dispose(); session.dispose();
  next.finish();
  expect(await task).toMatchObject({ outcome: 'superseded', actual: 'unavailable' });
  for (const port of [old, next]) expect(port.calls.filter(c => c.type === 'dispose')).toHaveLength(1);
  expect(resources[1]!.commit).not.toHaveBeenCalled();
  expect(next.calls.filter(c => c.type === 'start')).toHaveLength(0);
});

test('multiple successful switches clean every port and surface exactly once', async () => {
  const ports = Array.from({ length: 5 }, () => new FakeRenderer({ actual: 'webgl2' }));
  const { session, resources } = makeHarness(ports);
  await session.init(target);
  for (let i = 1; i < ports.length; i++) await session.reinitialize();
  session.dispose();
  for (const candidate of resources) {
    expect(candidate.commit).toHaveBeenCalledOnce();
    expect(candidate.discard).toHaveBeenCalledOnce();
    expect((candidate.port as FakeRenderer).calls.filter(c => c.type === 'dispose')).toHaveLength(1);
  }
});

test('factory failure retains the prior renderer and resolves an explicit failure', async () => {
  const { session } = makeHarness([new FakeRenderer({ actual: 'webgl2' })]);
  await session.init(target); session.start();
  expect(await session.reinitialize()).toMatchObject({ outcome: 'failed', actual: 'webgl2', retainedPrevious: true });
  expect(session.initializing).toBe(false);
  expect(session.getStatus().running).toBe(true);
  session.dispose();
});

test('failure does not claim a retained backend if the old backend became unavailable during init', async () => {
  const old = new FakeRenderer({ actual: 'webgpu' });
  const next = new DeferredRenderer({ actual: 'unavailable' });
  const { session } = makeHarness([old, next]);
  await session.init(target);
  const task = session.reinitialize();
  old.setStatus({ actual: 'unavailable', running: false });
  next.finish();
  expect(await task).toMatchObject({ outcome: 'failed', actual: 'unavailable', retainedPrevious: false });
  session.dispose();
});


test('session snapshots nested constructor and apply inputs across reinitialization', async () => {
  const input = cloneConfig(DEFAULT_CONFIG);
  const ports = [new FakeRenderer({ actual: 'webgl2' }), new FakeRenderer({ actual: 'webgl2' })];
  let index = 0;
  const session = new RendererSession(input, () => resource(ports[index++]!));
  input.simulation.speed = 3; input.modes.vortex.vortexStrength = 4;
  await session.init(target);
  expect(ports[0]!.lastConfig).toEqual(DEFAULT_CONFIG);
  const next = cloneConfig(DEFAULT_CONFIG); next.camera.distance = 500; next.modes.attractor.attractorRadius = 8;
  session.applyConfig(next);
  next.camera.distance = 5; next.modes.attractor.attractorRadius = 1;
  await session.reinitialize();
  expect(ports[1]!.lastConfig?.camera.distance).toBe(500);
  expect(ports[1]!.lastConfig?.modes.attractor.attractorRadius).toBe(8);
  expect(ports[0]!.calls.find(c => c.type === 'applyConfig')?.config).toEqual(DEFAULT_CONFIG);
  session.dispose();
});

test('visual effects and camera preset reach the active port and survive a backend switch before commit', async () => {
  const old = new FakeRenderer({ actual: 'webgpu' });
  const next = new FakeRenderer({ actual: 'webgl2' });
  const { session, resources } = makeHarness([old, next]);
  await session.init(target);

  const fx = { ...DEFAULT_VISUAL_EFFECTS, bloomEnabled: true, colorMode: 'velocity' as const };
  session.applyVisualEffects(fx);
  session.setCameraPreset('top');
  fx.bloomEnabled = false;

  expect(old.lastVisualEffects).toMatchObject({ bloomEnabled: true, colorMode: 'velocity' });
  expect(old.lastCameraPreset).toBe('top');
  expect(old.lastVisualEffects).not.toBe(fx);

  const order: string[] = [];
  const apply = next.applyVisualEffects.bind(next);
  next.applyVisualEffects = (value) => { order.push('applyVisualEffects'); apply(value); };
  resources[1]!.commit = () => { order.push('commit'); };

  await session.reinitialize();

  expect(order).toEqual(['applyVisualEffects', 'commit']);
  expect(next.lastVisualEffects).toMatchObject({ bloomEnabled: true, colorMode: 'velocity' });
  expect(next.lastCameraPreset).toBe('top');
  session.dispose();
});

test('a rejected view-state forward keeps the previously accepted state for the next backend', async () => {
  const first = new FakeRenderer({ actual: 'webgpu' });
  const next = new FakeRenderer({ actual: 'webgl2' });
  const { session } = makeHarness([first, next]);
  await session.init(target);
  session.applyVisualEffects({ ...DEFAULT_VISUAL_EFFECTS, bloomEnabled: true });
  session.setCameraPreset('top');

  first.applyVisualEffects = () => { throw new Error('rejected effects'); };
  first.setCameraPreset = () => { throw new Error('rejected preset'); };
  expect(() => session.applyVisualEffects({ ...DEFAULT_VISUAL_EFFECTS, trailsEnabled: true }))
    .toThrow('rejected effects');
  expect(() => session.setCameraPreset('side')).toThrow('rejected preset');

  await session.reinitialize();

  expect(next.lastVisualEffects).toMatchObject({ bloomEnabled: true, trailsEnabled: false });
  expect(next.lastCameraPreset).toBe('top');
  session.dispose();
});

test('a disposed session stops forwarding view state', async () => {
  const port = new FakeRenderer({ actual: 'webgl2' });
  const { session } = makeHarness([port]);
  await session.init(target);
  session.dispose();

  session.applyVisualEffects({ ...DEFAULT_VISUAL_EFFECTS, trailsEnabled: true });
  session.setCameraPreset('closeup');

  expect(port.calls.some(c => c.type === 'applyVisualEffects' || c.type === 'setCameraPreset')).toBe(false);
});

const caps = (bloom: boolean): VisualCapabilities => ({
  bloom,
  trails: bloom,
  colorModes: ['solid', 'velocity', 'age'],
  cameraPresets: ['orbit', 'top', 'side', 'closeup'],
  pngCapture: true,
});

test('session reports the capabilities of the renderer that is actually visible', async () => {
  const first = new FakeRenderer({ actual: 'webgpu', visualCapabilities: caps(true) });
  const next = new FakeRenderer({ actual: 'webgl2', visualCapabilities: caps(false) });
  const { session } = makeHarness([first, next]);

  expect(session.getVisualCapabilities()).toMatchObject({ bloom: false, pngCapture: false });

  await session.init(target);
  expect(session.getVisualCapabilities()).toEqual(caps(true));

  await session.reinitialize();
  expect(session.getVisualCapabilities().bloom).toBe(false);

  session.dispose();
  expect(session.getVisualCapabilities()).toMatchObject({ bloom: false, pngCapture: false });
});

test('session keeps reporting the active capabilities while a replacement is staged', async () => {
  const active = new FakeRenderer({ actual: 'webgpu', visualCapabilities: caps(true) });
  const staged = new DeferredRenderer({ actual: 'webgl2', visualCapabilities: caps(false) });
  const { session } = makeHarness([active, staged]);
  await session.init(target);

  const switching = session.reinitialize();
  expect(session.initializing).toBe(true);
  expect(session.getVisualCapabilities().bloom).toBe(true);

  staged.finish();
  await switching;
  expect(session.getVisualCapabilities().bloom).toBe(false);
  session.dispose();
});

test('session forwards capturePng to the active port', async () => {
  const port = new FakeRenderer({ actual: 'webgl2', pngCapture: true });
  const { session } = makeHarness([port]);
  await session.init(target);

  const first = await session.capturePng();
  const second = await session.capturePng();

  expect(first).toMatchObject({ width: 1, height: 1 });
  expect(second.bytes).toBeInstanceOf(Uint8Array);
  expect(port.calls.filter(c => c.type === 'capturePng')).toHaveLength(2);
  session.dispose();
});

test('session refuses a capture with a reason the UI can branch on', async () => {
  const unsupported = new FakeRenderer({ actual: 'webgl2' });
  const withoutRenderer = makeHarness([unsupported]).session;
  await expect(withoutRenderer.capturePng()).rejects.toMatchObject({ reason: 'unavailable' });

  await withoutRenderer.init(target);
  await expect(withoutRenderer.capturePng()).rejects.toMatchObject({ reason: 'unsupported' });
  withoutRenderer.dispose();
  await expect(withoutRenderer.capturePng()).rejects.toMatchObject({ reason: 'cancelled' });

  const supported = new FakeRenderer({ actual: 'webgl2', pngCapture: true });
  const message = makeHarness([supported]).session;
  await message.init(target);
  message.dispose();
  await expect(message.capturePng()).rejects.toMatchObject({ reason: 'cancelled' });
});

test('session turns a synchronous capture throw into a rejection', async () => {
  const port = new FakeRenderer({ actual: 'webgl2', pngCapture: true });
  const { session } = makeHarness([port]);
  await session.init(target);
  port.capturePng = () => { throw new Error('no frame'); };

  await expect(session.capturePng()).rejects.toThrow('no frame');
  session.dispose();
});
