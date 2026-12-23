import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_GPU_MEASUREMENT_AGE_MS } from '../../src/core/renderer/RendererPort.ts';
import { DEFAULT_VISUAL_EFFECTS } from '../../src/core/types/visual.ts';
import { ThreeRendererAdapter } from '../../src/simulations/rendererAdapter.ts';
import type { Scene, PerspectiveCamera } from 'three/webgpu';
import type { ParticleBuffers } from '../../src/simulations/shared/particleBuffers.ts';
import type { ParticleMaterial } from '../../src/simulations/shared/particleMaterial.ts';
import { DEFAULT_CONFIG, cloneConfig } from '../../src/presets/preset.ts';

const harness = vi.hoisted(() => ({
  scenario: '' as string,
  buffers: [] as ParticleBuffers[],
  scene: null as Scene | null,
  camera: null as PerspectiveCamera | null,
  controls: [] as Array<EventTarget & { enabled: boolean; autoRotate: boolean; target: import('three').Vector3; update: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> }>,
  error: null as Error | null,
  deferNextCompute: false,
  deferTimestamps: false,
  deferWebGLInit: false,
  webGLInitStarted: false,
  resolveWebGLInit: null as (() => void) | null,
  rejectWebGLInit: null as ((error: Error) => void) | null,
  timestampSupported: false,
  timestampValue: 4,
  cachedTimestamp: false,
  noticeInsertions: 0,
  /** Post-processing pipelines the adapter built, in order (#137). */
  postProcessing: [] as Array<{
    key: string;
    fx: import('../../src/core/types/visual.ts').VisualEffectsState;
    updates: Array<import('../../src/core/types/visual.ts').VisualEffectsState>;
    renders: number;
    disposed: boolean;
    renderer: unknown;
  }>,
  postProcessingBuildError: null as Error | null,
  postProcessingRenderError: null as Error | null,
  /** Compute nodes in submission order, plus dispose events, for #103 ordering checks. */
  computeLog: [] as Array<{ kind: 'compute' | 'dispose'; node: unknown }>,
  instances: [] as Array<{
    forceWebGL: boolean;
    canvas: HTMLCanvasElement | undefined;
    disposed: boolean;
    backendDisposed: boolean;
    internalFallbackUsed: boolean;
    animationLoopValues: unknown[];
    animationLoopCallback: ((time: number) => void) | null;
    resolveCompute: (() => void) | null;
    resolveTimestamp: ((durationMs: number) => void) | null;
    timestampResolveCalls: number;
    renders: number;
    triggerDeviceLost: () => void;
  }>,
}));

vi.mock('three/addons/controls/OrbitControls.js', async () => {
  const { Vector3 } = await import('three/webgpu');
  class OrbitControls extends EventTarget {
    enabled = true;
    autoRotate = false;
    enableDamping = false;
    dampingFactor = 0.05;
    target = new Vector3();
    update = vi.fn();
    dispose = vi.fn();
    constructor() {
      super();
      harness.controls.push(this);
    }
  }
  return { OrbitControls };
});

vi.mock('../../src/simulations/shared/particleBuffers.ts', async () => {
  const actual = await vi.importActual<typeof import('../../src/simulations/shared/particleBuffers.ts')>('../../src/simulations/shared/particleBuffers.ts');
  return { ...actual, createParticleBuffers: (count: number) => {
    const buffers = actual.createParticleBuffers(count);
    harness.buffers.push(buffers);
    return buffers;
  } };
});

vi.mock('../../src/simulations/backend/postProcessing.ts', async () => {
  const { postProcessingKey } = await import('../../src/simulations/backend/visualEffects.ts');
  return {
    createPostProcessing: (renderer: unknown, _scene: unknown, _camera: unknown, fx: import('../../src/core/types/visual.ts').VisualEffectsState) => {
      if (harness.postProcessingBuildError) throw harness.postProcessingBuildError;
      const record = { key: postProcessingKey(fx), fx: { ...fx }, updates: [] as Array<typeof fx>, renders: 0, disposed: false, renderer };
      harness.postProcessing.push(record);
      return {
        key: record.key,
        update: (next: typeof fx) => { record.updates.push({ ...next }); },
        render: () => {
          if (harness.postProcessingRenderError) throw harness.postProcessingRenderError;
          record.renders += 1;
        },
        dispose: () => { record.disposed = true; },
      };
    },
  };
});

vi.mock('three/webgpu', async () => {
  const actual = await vi.importActual<typeof import('three/webgpu')>('three/webgpu');

  class MockWebGPURenderer {
    readonly backend: {
      isWebGPUBackend?: boolean; isWebGLBackend?: boolean; dispose?: () => Promise<void>;
      timestampQueryPool: { compute: {
        lastValue: number; pendingResolve: boolean; frames: number[];
        getTimestampFrames(): number[];
      } };
    };
    readonly info = { frame: 0 };
    readonly domElement: HTMLCanvasElement;
    readonly record: (typeof harness.instances)[number];
    _getFallback: ((error: unknown) => void) | null;
    onDeviceLost: (info: { api: string; message: string; reason: string | null; originalEvent: unknown }) => void = () => {};

    constructor(readonly options: { forceWebGL?: boolean; canvas?: HTMLCanvasElement }) {
      this.domElement = options.canvas!;
      this.record = {
        forceWebGL: options.forceWebGL === true,
        canvas: options.canvas,
        disposed: false,
        backendDisposed: false,
        internalFallbackUsed: false,
        animationLoopValues: [],
        animationLoopCallback: null,
        resolveCompute: null,
        resolveTimestamp: null,
        timestampResolveCalls: 0,
        renders: 0,
        triggerDeviceLost: () => this.onDeviceLost({ api: 'WebGPU', message: 'Device removed', reason: 'unknown', originalEvent: null }),
      };
      harness.instances.push(this.record);
      const backend = this.record.forceWebGL
        ? { isWebGLBackend: true, dispose: async () => { this.record.backendDisposed = true; } }
        : { isWebGPUBackend: true, dispose: async () => { this.record.backendDisposed = true; } };
      this.backend = { ...backend, timestampQueryPool: { compute: {
        lastValue: 0, pendingResolve: false, frames: [],
        getTimestampFrames() { return this.frames; },
      } } };
      this._getFallback = this.record.forceWebGL
        ? null
        : () => {
          this.record.internalFallbackUsed = true;
          Object.assign(this.backend, { isWebGPUBackend: false, isWebGLBackend: true });
        };
    }

    async init(): Promise<void> {
      if (this.record.forceWebGL) {
        if (harness.deferWebGLInit) {
          harness.webGLInitStarted = true;
          harness.deferWebGLInit = false;
          await new Promise<void>((resolve, reject) => {
            harness.resolveWebGLInit = resolve;
            harness.rejectWebGLInit = reject;
          });
        }
        return;
      }
      if (this.options.canvas?.getContext('webgpu') === null) {
        throw new Error('Canvas context mode is already locked to another API.');
      }
      let error: Error | null = null;
      if (harness.scenario === 'init-programming') error = harness.error;
      if (harness.scenario === 'init-no-adapter') error = new Error('THREE.WebGPUBackend: Unable to create WebGPU adapter.');
      if (error !== null) {
        if (this._getFallback !== null) {
          this._getFallback(error);
          return;
        }
        throw error;
      }
    }

    compute(node?: unknown): Promise<void> | void {
      harness.computeLog.push({ kind: 'compute', node });
      if (this.record.forceWebGL) return;
      if (harness.deferNextCompute) {
        harness.deferNextCompute = false;
        return new Promise<void>((resolve) => { this.record.resolveCompute = resolve; });
      }
      if (harness.scenario === 'compute-programming') throw harness.error;
      if (harness.scenario === 'compute-device-lost') {
        this.onDeviceLost({ api: 'WebGPU', message: 'Device removed', reason: 'unknown', originalEvent: null });
        throw harness.error;
      }
    }

    async setAnimationLoop(callback: ((time: number) => void) | null): Promise<void> {
      this.record.animationLoopValues.push(callback);
      if (callback) this.record.animationLoopCallback = callback;
      if (this.record.forceWebGL || callback === null) return;
      if (harness.scenario === 'animation-programming') throw harness.error;
      if (harness.scenario === 'animation-device-lost') {
        this.onDeviceLost({ api: 'WebGPU', message: 'Device removed', reason: 'unknown', originalEvent: null });
        throw harness.error;
      }
    }

    setPixelRatio(): void {}
    setSize(): void {}
    hasFeature(): boolean { return harness.timestampSupported; }
    resolveTimestampsAsync(): Promise<number> {
      this.record.timestampResolveCalls += 1;
      const pool = this.backend.timestampQueryPool.compute;
      const frame = this.info.frame;
      if (harness.cachedTimestamp) return Promise.resolve(pool.lastValue);
      const resolved = (duration: number): number => {
        pool.frames = [frame];
        pool.lastValue = duration;
        return duration;
      };
      if (harness.deferTimestamps) {
        return new Promise((resolve) => { this.record.resolveTimestamp = value => resolve(resolved(value)); });
      }
      return Promise.resolve(resolved(harness.timestampValue));
    }
    render(scene: Scene, camera: PerspectiveCamera): void {
      if (harness.scenario === 'render-error') throw new Error('render failed');
      harness.scene = scene; harness.camera = camera; this.info.frame += 1;
      this.record.renders += 1;
    }
    dispose(): void { this.record.disposed = true; }
  }

  return { ...actual, WebGPURenderer: MockWebGPURenderer };
});

function makeCanvas(context: WebGL2RenderingContext | null = {} as WebGL2RenderingContext): HTMLCanvasElement {
  const host = { current: null as HTMLCanvasElement | null };
  const create = (): HTMLCanvasElement => {
    let contextMode: string | null = null;
    const canvas = new EventTarget() as HTMLCanvasElement;
    Object.defineProperties(canvas, {
      parentElement: { configurable: true, get: () => host },
      parentNode: { configurable: true, get: () => host },
    });
    Object.assign(canvas, {
      getRootNode: () => canvas,
      getContext: vi.fn((type: string) => {
        if (contextMode !== null && contextMode !== type) return null;
        contextMode = type;
        return context;
      }),
      cloneNode: vi.fn(() => create()),
      replaceWith: vi.fn((replacement: HTMLCanvasElement) => { host.current = replacement; }),
      insertAdjacentElement: vi.fn(() => { harness.noticeInsertions += 1; return null; }),
    });
    return canvas;
  };
  const canvas = create();
  host.current = canvas;
  return canvas;
}

async function expectDisposed(record: (typeof harness.instances)[number], initialized = true): Promise<void> {
  if (!initialized) {
    await vi.waitFor(() => expect(record.backendDisposed).toBe(true));
    expect(record.disposed).toBe(false);
    expect(record.animationLoopValues).not.toContain(null);
    return;
  }
  await vi.waitFor(() => expect(record.disposed).toBe(true));
  expect(record.animationLoopValues).toContain(null);
}

describe('ThreeRendererAdapter initialization error classification', () => {
  beforeEach(() => {
    harness.scenario = '';
    harness.buffers.length = 0;
    harness.controls.length = 0;
    harness.scene = null;
    harness.camera = null;
    harness.error = null;
    harness.deferNextCompute = false;
    harness.deferTimestamps = false;
    harness.deferWebGLInit = false;
    harness.webGLInitStarted = false;
    harness.resolveWebGLInit = null;
    harness.rejectWebGLInit = null;
    harness.timestampSupported = false;
    harness.timestampValue = 4;
    harness.cachedTimestamp = false;
    harness.noticeInsertions = 0;
    harness.postProcessing.length = 0;
    harness.postProcessingBuildError = null;
    harness.postProcessingRenderError = null;
    harness.computeLog.length = 0;
    harness.instances.length = 0;
    vi.stubGlobal('navigator', { gpu: { requestAdapter: vi.fn(async () => ({})) } });
    vi.stubGlobal('document', {
      createElement: () => ({
        className: '',
        textContent: '',
        setAttribute: vi.fn(),
        remove: vi.fn(),
      }),
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('propagates an unexpected renderer.init error and disposes without trying WebGL2', async () => {
    const error = new TypeError('invalid renderer configuration');
    harness.scenario = 'init-programming';
    harness.error = error;
    const adapter = new ThreeRendererAdapter(makeCanvas(), DEFAULT_CONFIG);

    await expect(adapter.init({ width: 640, height: 480, pixelRatio: 1 })).rejects.toBe(error);

    expect(harness.instances).toHaveLength(1);
    expect(harness.instances[0]?.forceWebGL).toBe(false);
    expect(harness.instances[0]?.internalFallbackUsed).toBe(false);
    await expectDisposed(harness.instances[0]!, false);
  });

  it('falls back for Three r186.1 explicit no-adapter result and disposes the failed renderer', async () => {
    harness.scenario = 'init-no-adapter';
    const adapter = new ThreeRendererAdapter(makeCanvas(), DEFAULT_CONFIG);

    await expect(adapter.init({ width: 640, height: 480, pixelRatio: 1 })).resolves.toBe('webgl2');

    expect(harness.instances).toHaveLength(2);
    expect(harness.instances[0]?.forceWebGL).toBe(false);
    expect(harness.instances[1]?.forceWebGL).toBe(true);
    await expectDisposed(harness.instances[0]!, false);
    adapter.dispose();
  });

  it('reports unavailable when WebGL2 cannot create a context', async () => {
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('document', {
      createElement: () => ({
        setAttribute: vi.fn(),
        remove: vi.fn(),
      }),
    });
    const canvas = makeCanvas(null);
    const adapter = new ThreeRendererAdapter(canvas, { ...DEFAULT_CONFIG, backendPreference: 'webgl2' });

    await expect(adapter.init({ width: 640, height: 480, pixelRatio: 1 })).resolves.toBe('unavailable');

    expect(harness.instances).toHaveLength(0);
    expect(canvas.insertAdjacentElement).toHaveBeenCalledOnce();
  });

  it('propagates an unexpected init-kernel compute error and disposes without fallback', async () => {
    const error = new TypeError('invalid TSL compute graph');
    harness.scenario = 'compute-programming';
    harness.error = error;
    const adapter = new ThreeRendererAdapter(makeCanvas(), DEFAULT_CONFIG);

    await expect(adapter.init({ width: 640, height: 480, pixelRatio: 1 })).rejects.toBe(error);

    expect(harness.instances).toHaveLength(1);
    await expectDisposed(harness.instances[0]!);
  });

  it('falls back only when the renderer reports device loss during init-kernel compute', async () => {
    harness.scenario = 'compute-device-lost';
    harness.error = new Error('device queue unavailable');
    const adapter = new ThreeRendererAdapter(makeCanvas(), DEFAULT_CONFIG);

    await expect(adapter.init({ width: 640, height: 480, pixelRatio: 1 })).resolves.toBe('webgl2');

    expect(harness.instances).toHaveLength(2);
    await expectDisposed(harness.instances[0]!);
    adapter.dispose();
  });

  it('propagates an unexpected setAnimationLoop error and disposes without fallback', async () => {
    const error = new TypeError('invalid animation loop callback');
    harness.scenario = 'animation-programming';
    harness.error = error;
    const adapter = new ThreeRendererAdapter(makeCanvas(), DEFAULT_CONFIG);

    await expect(adapter.init({ width: 640, height: 480, pixelRatio: 1 })).rejects.toBe(error);

    expect(harness.instances).toHaveLength(1);
    await expectDisposed(harness.instances[0]!);
  });

  it('falls back only when the renderer reports device loss while starting its animation loop', async () => {
    harness.scenario = 'animation-device-lost';
    harness.error = new Error('device queue unavailable');
    const adapter = new ThreeRendererAdapter(makeCanvas(), DEFAULT_CONFIG);

    await expect(adapter.init({ width: 640, height: 480, pixelRatio: 1 })).resolves.toBe('webgl2');

    expect(harness.instances).toHaveLength(2);
    await expectDisposed(harness.instances[0]!);
    adapter.dispose();
  });

  it('clears GPU timing on pause and reset and ignores a result that resolves after pause', async () => {
    harness.timestampSupported = true;
    harness.deferTimestamps = true;
    vi.useFakeTimers();
    const adapter = new ThreeRendererAdapter(makeCanvas(), DEFAULT_CONFIG);
    await adapter.init({ width: 640, height: 480, pixelRatio: 1 });
    adapter.start();
    const frame = harness.instances[0]!.animationLoopCallback!;

    for (let index = 1; index <= 30; index += 1) frame(index * 16);
    await vi.waitFor(() => expect(harness.instances[0]?.resolveTimestamp).toBeTypeOf('function'));
    adapter.pause();
    expect(adapter.getStatus()).toMatchObject({ gpuTimingAvailable: false, measurementAgeMs: null, gpuTimeMs: null });

    harness.instances[0]!.resolveTimestamp!(3.25);
    await Promise.resolve();
    await Promise.resolve();
    expect(adapter.getStatus()).toMatchObject({ gpuTimingAvailable: false, measurementAgeMs: null, gpuTimeMs: null });

    adapter.start();
    for (let index = 31; index <= 60; index += 1) frame(index * 16);
    await vi.waitFor(() => expect(harness.instances[0]?.resolveTimestamp).toBeTypeOf('function'));
    harness.instances[0]!.resolveTimestamp!(3.25);
    await vi.waitFor(() => expect(adapter.getStatus().gpuTimingAvailable).toBe(true));
    expect(adapter.getStatus().measurementAgeMs).not.toBeNull();

    await vi.advanceTimersByTimeAsync(MAX_GPU_MEASUREMENT_AGE_MS + 1);
    expect(adapter.getStatus()).toMatchObject({ gpuTimingAvailable: false, gpuTimeMs: null });
    expect(adapter.getStatus().measurementAgeMs).toBeGreaterThan(MAX_GPU_MEASUREMENT_AGE_MS);

    adapter.reset();
    expect(adapter.getStatus()).toMatchObject({ gpuTimingAvailable: false, measurementAgeMs: null, gpuTimeMs: null });
    adapter.dispose();
  });

  it.each(['pause', 'reset', 'dispose'] as const)(
    'does not start a timestamp query when sampled compute resolves after %s',
    async (action) => {
      harness.timestampSupported = true;
      harness.deferTimestamps = true;
      const adapter = new ThreeRendererAdapter(makeCanvas(), DEFAULT_CONFIG);
      await adapter.init({ width: 640, height: 480, pixelRatio: 1 });
      adapter.start();
      const frame = harness.instances[0]!.animationLoopCallback!;
      for (let index = 1; index < 10; index += 1) frame(index * 16);
      harness.deferNextCompute = true;
      frame(10 * 16);
      await vi.waitFor(() => expect(harness.instances[0]?.resolveCompute).toBeTypeOf('function'));

      if (action === 'pause') adapter.pause();
      else if (action === 'reset') adapter.reset();
      else adapter.dispose();
      harness.instances[0]!.resolveCompute!();
      await Promise.resolve();
      await Promise.resolve();

      expect(harness.instances[0]?.timestampResolveCalls).toBe(0);
      expect(adapter.getStatus()).toMatchObject({
        gpuTimingAvailable: false,
        measurementAgeMs: null,
        gpuTimeMs: null,
      });
      if (action !== 'dispose') adapter.dispose();
    },
  );

  it.each(['webgpu', 'webgl2'] as const)('does not renew stale cached timing on %s', async backendPreference => {
    harness.timestampSupported = true;
    vi.useFakeTimers();
    const adapter = new ThreeRendererAdapter(makeCanvas(), { ...DEFAULT_CONFIG, backendPreference });
    await adapter.init({ width: 640, height: 480, pixelRatio: 1 });
    adapter.start();
    const frame = harness.instances[0]!.animationLoopCallback!;
    for (let index = 1; index <= 10; index += 1) frame(index * 16);
    await vi.advanceTimersByTimeAsync(0);
    expect(adapter.getStatus()).toMatchObject({ gpuTimingAvailable: true, gpuTimeMs: 4 });
    await vi.advanceTimersByTimeAsync(MAX_GPU_MEASUREMENT_AGE_MS + 1);
    expect(adapter.getStatus().gpuTimingAvailable).toBe(false);

    harness.cachedTimestamp = true;
    for (let index = 11; index <= 20; index += 1) frame(index * 16);
    await vi.advanceTimersByTimeAsync(0);
    expect(adapter.getStatus()).toMatchObject({ gpuTimingAvailable: false, gpuTimeMs: null });
    expect(adapter.getStatus().measurementAgeMs).not.toBe(0);
    adapter.dispose();
  });

  type ConfigEdit = (config: ReturnType<typeof cloneConfig>) => void;
  const COMPUTE_CHANGES: Array<[string, ConfigEdit]> = [
    ['speed', (config) => { config.simulation.speed = 2; }],
    ['mode', (config) => { config.mode = 'vortex'; }],
    ['particle count', (config) => { config.simulation.particleCount = 2000; }],
    ['spawn radius', (config) => { config.simulation.spawnRadius = 20; }],
    ['lifetime', (config) => { config.simulation.lifetime = 9; }],
    ['active attractor strength', (config) => { config.modes.attractor.attractorStrength = 3; }],
    ['active attractor radius', (config) => { config.modes.attractor.attractorRadius = 12; }],
    ['active attractor damping', (config) => { config.modes.attractor.attractorDamping = 0.9; }],
  ];

  async function adapterWithCachedTiming(): Promise<{ adapter: ThreeRendererAdapter; frame: (time: number) => void }> {
    harness.timestampSupported = true;
    vi.useFakeTimers();
    const config = cloneConfig(DEFAULT_CONFIG);
    config.simulation.particleCount = 1000;
    const adapter = new ThreeRendererAdapter(makeCanvas(), config);
    await adapter.init({ width: 640, height: 480, pixelRatio: 1 });
    adapter.start();
    const frame = harness.instances[0]!.animationLoopCallback!;
    for (let index = 1; index <= 10; index += 1) frame(index * 16);
    await vi.advanceTimersByTimeAsync(0);
    expect(adapter.getStatus()).toMatchObject({ gpuTimingAvailable: true, gpuTimeMs: 4 });
    return { adapter, frame };
  }

  function edited(edit: ConfigEdit): ReturnType<typeof cloneConfig> {
    const next = cloneConfig(DEFAULT_CONFIG);
    next.simulation.particleCount = 1000;
    edit(next);
    return next;
  }

  it.each(COMPUTE_CHANGES)('invalidates cached GPU timing immediately when %s changes (#97)', async (_name, edit) => {
    const { adapter } = await adapterWithCachedTiming();
    adapter.applyConfig(edited(edit));
    // No frame has been submitted under the new workload.
    expect(adapter.getStatus()).toMatchObject({ gpuTimingAvailable: false, measurementAgeMs: null, gpuTimeMs: null });
    await vi.advanceTimersByTimeAsync(0);
    expect(adapter.getStatus()).toMatchObject({ gpuTimingAvailable: false, measurementAgeMs: null, gpuTimeMs: null });
    expect(adapter.getStatus()).toMatchObject({ running: true });
    adapter.dispose();
  });

  it.each(COMPUTE_CHANGES.filter(([name]) => ['speed', 'mode', 'particle count'].includes(name)))(
    'rejects an in-flight timing from before a %s change (#97)',
    async (_name, edit) => {
      harness.timestampSupported = true;
      harness.deferTimestamps = true;
      const config = cloneConfig(DEFAULT_CONFIG);
      config.simulation.particleCount = 1000;
      const adapter = new ThreeRendererAdapter(makeCanvas(), config);
      await adapter.init({ width: 640, height: 480, pixelRatio: 1 });
      adapter.start();
      const frame = harness.instances[0]!.animationLoopCallback!;
      for (let index = 1; index <= 10; index += 1) frame(index * 16);
      await vi.waitFor(() => expect(harness.instances[0]?.resolveTimestamp).toBeTypeOf('function'));
      const resolveOld = harness.instances[0]!.resolveTimestamp!;

      adapter.applyConfig(edited(edit));
      resolveOld(3.25);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      expect(adapter.getStatus()).toMatchObject({ gpuTimingAvailable: false, measurementAgeMs: null, gpuTimeMs: null });
      adapter.dispose();
    },
  );

  it('publishes a new timing for the changed workload after invalidation (#97)', async () => {
    const { adapter, frame } = await adapterWithCachedTiming();
    adapter.applyConfig(edited((config) => { config.simulation.speed = 2; }));
    expect(adapter.getStatus().gpuTimingAvailable).toBe(false);

    harness.timestampValue = 2.5;
    for (let index = 11; index <= 20; index += 1) frame(index * 16);
    await vi.advanceTimersByTimeAsync(0);
    expect(adapter.getStatus()).toMatchObject({ gpuTimingAvailable: true, gpuTimeMs: 2.5 });
    adapter.dispose();
  });

  it.each([
    ['an identical config', () => {}],
    ['particle size', (config) => { config.simulation.particleSize = 6; }],
    ['particle color', (config) => { config.rendering.particleColor = '#ff0000'; }],
    ['camera distance', (config) => { config.camera.distance = 80; }],
    ['inactive vortex parameters', (config) => { config.modes.vortex.vortexStrength = 3; }],
  ] as Array<[string, ConfigEdit]>)('keeps the current GPU timing for %s (#97)', async (_name, edit) => {
    const { adapter } = await adapterWithCachedTiming();
    adapter.applyConfig(edited(edit));
    expect(adapter.getStatus()).toMatchObject({ gpuTimingAvailable: true, gpuTimeMs: 4 });
    adapter.dispose();
  });

  it('ages a GPU sample from compute submission, including delayed timestamp readback', async () => {
    harness.timestampSupported = true;
    harness.deferTimestamps = true;
    vi.useFakeTimers();
    const adapter = new ThreeRendererAdapter(makeCanvas(), DEFAULT_CONFIG);
    await adapter.init({ width: 640, height: 480, pixelRatio: 1 });
    adapter.start();
    const frame = harness.instances[0]!.animationLoopCallback!;
    for (let index = 1; index <= 10; index += 1) frame(index * 16);

    expect(harness.instances[0]?.timestampResolveCalls).toBe(1);
    await vi.advanceTimersByTimeAsync(500);
    harness.instances[0]!.resolveTimestamp!(3.25);
    await vi.waitFor(() => expect(adapter.getStatus().gpuTimingAvailable).toBe(true));

    expect(adapter.getStatus().measurementAgeMs).toBeGreaterThanOrEqual(500);
    adapter.dispose();
  });

  it('rejects late GPU timing from the lost renderer and samples the recovered renderer independently', async () => {
    harness.timestampSupported = true;
    harness.deferTimestamps = true;
    harness.deferWebGLInit = true;
    const adapter = new ThreeRendererAdapter(makeCanvas(), DEFAULT_CONFIG);
    await adapter.init({ width: 640, height: 480, pixelRatio: 1 });
    adapter.start();
    const lost = harness.instances[0]!;
    for (let index = 1; index <= 10; index += 1) lost.animationLoopCallback!(index * 16);
    expect(lost.timestampResolveCalls).toBe(1);

    lost.triggerDeviceLost();
    await vi.waitFor(() => expect(harness.webGLInitStarted).toBe(true));
    expect(adapter.getStatus()).toMatchObject({
      actual: 'unavailable', measurementAgeMs: null, gpuTimingAvailable: false, gpuTimeMs: null,
    });
    harness.resolveWebGLInit!();
    await vi.waitFor(() => expect(adapter.getStatus()).toMatchObject({ actual: 'webgl2', running: true }));
    const recovered = harness.instances[1]!;
    for (let index = 1; index <= 10; index += 1) recovered.animationLoopCallback!(index * 16);
    expect(recovered.timestampResolveCalls).toBe(1);

    lost.resolveTimestamp!(99);
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    expect(adapter.getStatus()).toMatchObject({
      actual: 'webgl2', measurementAgeMs: null, gpuTimingAvailable: false, gpuTimeMs: null,
    });
    // A stale request's finally handler must not unlock the new in-flight query.
    for (let index = 11; index <= 20; index += 1) recovered.animationLoopCallback!(index * 16);
    expect(recovered.timestampResolveCalls).toBe(1);
    recovered.resolveTimestamp!(2.5);
    await vi.waitFor(() => expect(adapter.getStatus()).toMatchObject({
      actual: 'webgl2', running: true, gpuTimingAvailable: true, gpuTimeMs: 2.5,
      measurementAgeMs: expect.any(Number),
    }));
    adapter.dispose();
  });

  it('recovers once to WebGL2 when the WebGPU device is lost after initialization', async () => {
    const canvas = makeCanvas();
    const adapter = new ThreeRendererAdapter(canvas, DEFAULT_CONFIG);
    await expect(adapter.init({ width: 640, height: 480, pixelRatio: 1 })).resolves.toBe('webgpu');
    adapter.start();

    harness.instances[0]!.triggerDeviceLost();

    await vi.waitFor(() => expect(adapter.getStatus()).toMatchObject({ actual: 'webgl2', running: true }));
    expect(harness.instances).toHaveLength(2);
    expect(harness.instances[1]?.forceWebGL).toBe(true);
    expect(harness.instances[1]?.canvas).not.toBe(canvas);
    expect(canvas.replaceWith).toHaveBeenCalledOnce();
    await expectDisposed(harness.instances[0]!);
    expect(harness.instances[1]?.disposed).toBe(false);
    adapter.dispose();
  });

  it('uses a fresh canvas because a canvas cannot switch from its WebGPU context to WebGL2', async () => {
    const canvas = makeCanvas();
    const adapter = new ThreeRendererAdapter(canvas, DEFAULT_CONFIG);
    await adapter.init({ width: 640, height: 480, pixelRatio: 1 });
    expect(canvas.getContext('webgpu')).not.toBeNull();

    harness.instances[0]!.triggerDeviceLost();

    await vi.waitFor(() => expect(adapter.getStatus().actual).toBe('webgl2'));
    expect(harness.instances[1]?.canvas).not.toBe(canvas);
    expect(harness.instances[1]?.canvas?.getContext('webgl2')).not.toBeNull();
    adapter.dispose();
  });

  it('keeps a pause requested while WebGL2 recovery initialization is pending', async () => {
    const adapter = new ThreeRendererAdapter(makeCanvas(), DEFAULT_CONFIG);
    await adapter.init({ width: 640, height: 480, pixelRatio: 1 });
    adapter.start();
    harness.deferWebGLInit = true;
    harness.instances[0]!.triggerDeviceLost();
    await vi.waitFor(() => expect(harness.webGLInitStarted).toBe(true));

    adapter.pause();
    harness.resolveWebGLInit?.();

    await vi.waitFor(() => expect(adapter.getStatus()).toMatchObject({ actual: 'webgl2', running: false }));
    expect(harness.instances).toHaveLength(2);
    adapter.dispose();
  });

  it('keeps a start requested while WebGL2 recovery initialization is pending', async () => {
    const adapter = new ThreeRendererAdapter(makeCanvas(), DEFAULT_CONFIG);
    await adapter.init({ width: 640, height: 480, pixelRatio: 1 });
    adapter.pause();
    harness.deferWebGLInit = true;
    harness.instances[0]!.triggerDeviceLost();
    await vi.waitFor(() => expect(harness.webGLInitStarted).toBe(true));

    adapter.start();
    harness.resolveWebGLInit?.();

    await vi.waitFor(() => expect(adapter.getStatus()).toMatchObject({ actual: 'webgl2', running: true }));
    expect(harness.instances).toHaveLength(2);
    adapter.dispose();
  });

  it.each(['disposed', 'new initialization generation'] as const)(
    'ignores a late recovery failure after the adapter is %s', async (state) => {
      const adapter = new ThreeRendererAdapter(makeCanvas(), DEFAULT_CONFIG);
      await adapter.init({ width: 640, height: 480, pixelRatio: 1 });
      harness.deferWebGLInit = true;
      harness.instances[0]!.triggerDeviceLost();
      await vi.waitFor(() => expect(harness.webGLInitStarted).toBe(true));

      let replacementIndex: number | null = null;
      if (state === 'disposed') {
        adapter.dispose();
      } else {
        adapter.applyConfig({ ...DEFAULT_CONFIG, backendPreference: 'webgl2' });
        await expect(adapter.init({ width: 640, height: 480, pixelRatio: 1 })).resolves.toBe('webgl2');
        replacementIndex = harness.instances.length - 1;
        expect(adapter.getStatus().actual).toBe('webgl2');
      }

      const insertionsBeforeLateFailure = harness.noticeInsertions;
      harness.rejectWebGLInit?.(new Error('late recovery failure'));
      await vi.waitFor(() => expect(harness.instances[1]?.backendDisposed).toBe(true));
      await new Promise<void>(resolve => setTimeout(resolve, 0));

      expect(harness.noticeInsertions).toBe(insertionsBeforeLateFailure);
      if (state === 'disposed') {
        expect(adapter.getStatus()).toMatchObject({ actual: 'unavailable', running: false });
      } else {
        expect(adapter.getStatus()).toMatchObject({ actual: 'webgl2', running: false });
        expect(harness.instances[replacementIndex!]?.disposed).toBe(false);
      }
      adapter.dispose();
    },
  );

  it('ages completed FPS samples and waits for new frames after pause, reset, replacement and dispose', async () => {
    const clock = vi.spyOn(performance, 'now');
    let now = 1000;
    clock.mockImplementation(() => now);
    const config = cloneConfig(DEFAULT_CONFIG);
    config.simulation.particleCount = 1000;
    const adapter = new ThreeRendererAdapter(makeCanvas(), config);
    const target = { width: 640, height: 480, pixelRatio: 1 };
    const empty = { fps: null, fpsAgeMs: null, gpuTimeMs: null };
    const renderWindow = () => {
      const frame = harness.instances.at(-1)!.animationLoopCallback!;
      frame(now);
      now += 500;
      frame(now);
    };
    try {
      await adapter.init(target);
      adapter.start();
      expect(adapter.getStatus()).toMatchObject(empty);
      renderWindow();
      expect(adapter.getStatus()).toMatchObject({ fps: 2, fpsAgeMs: 0, measurementAgeMs: null });
      now += 2001;
      expect(adapter.getStatus()).toMatchObject({ fps: 2, fpsAgeMs: 2001, running: true, measurementAgeMs: null });
      const record = harness.instances.at(-1)!;
      harness.scenario = 'render-error';
      expect(() => record.animationLoopCallback!(now)).toThrow('render failed');
      harness.scenario = '';
      expect(adapter.getStatus()).toMatchObject({ fps: 2, fpsAgeMs: 2001 });
      adapter.pause();
      const beforePause = record.renders;
      renderWindow();
      expect(record.renders).toBe(beforePause + 1);
      harness.controls.at(-1)!.dispatchEvent(new Event('change'));
      renderWindow();
      expect(record.renders).toBe(beforePause + 2);
      expect(adapter.getStatus()).toMatchObject(empty);
      adapter.start();
      expect(adapter.getStatus()).toMatchObject(empty);
      renderWindow();
      expect(adapter.getStatus()).toMatchObject({ fps: 2, fpsAgeMs: 0 });
      const larger = cloneConfig(config);
      larger.simulation.particleCount = 2000;
      adapter.applyConfig(larger);
      expect(adapter.getStatus()).toMatchObject(empty);
      renderWindow();
      expect(adapter.getStatus()).toMatchObject({ fps: 2, fpsAgeMs: 0 });
      adapter.reset();
      expect(adapter.getStatus()).toMatchObject(empty);
      renderWindow();
      expect(adapter.getStatus()).toMatchObject({ fps: 2, fpsAgeMs: 0 });
      await adapter.init(target);
      expect(adapter.getStatus()).toMatchObject({ ...empty, running: false });
      adapter.start();
      renderWindow();
      expect(adapter.getStatus()).toMatchObject({ fps: 2, fpsAgeMs: 0 });
      adapter.dispose();
      expect(adapter.getStatus()).toMatchObject({ ...empty, running: false });
    } finally {
      adapter.dispose();
      clock.mockRestore();
    }
  });

  it('clears stale FPS and keeps GPU timing unavailable during and after failed recovery', async () => {
    harness.timestampSupported = true;
    harness.deferWebGLInit = true;
    const adapter = new ThreeRendererAdapter(makeCanvas(), DEFAULT_CONFIG);
    await adapter.init({ width: 640, height: 480, pixelRatio: 1 });
    adapter.start();
    const frame = harness.instances[0]!.animationLoopValues.at(-1);
    expect(typeof frame).toBe('function');
    const startedAt = performance.now();
    for (let index = 0; index <= 32; index += 1) (frame as (time: number) => void)(startedAt + index * 20);
    await vi.waitFor(() => expect(adapter.getStatus()).toMatchObject({
      gpuTimingAvailable: true,
      gpuTimeMs: 4,
      fps: expect.any(Number),
      fpsAgeMs: expect.any(Number),
    }));

    harness.instances[0]!.triggerDeviceLost();
    await vi.waitFor(() => expect(harness.webGLInitStarted).toBe(true));
    expect(adapter.getStatus()).toMatchObject({
      actual: 'unavailable',
      gpuTimingAvailable: false,
      gpuTimeMs: null,
      fps: null,
      fpsAgeMs: null,
    });

    harness.rejectWebGLInit?.(new Error('WebGL2 recovery failed'));
    await vi.waitFor(() => expect(adapter.getStatus().actual).toBe('unavailable'));
    expect(adapter.getStatus()).toMatchObject({
      gpuTimingAvailable: false,
      gpuTimeMs: null,
      fps: null,
      fpsAgeMs: null,
    });
    adapter.dispose();
  });

  it('does not retry after the recovered WebGL2 renderer is lost', async () => {
    const adapter = new ThreeRendererAdapter(makeCanvas(), DEFAULT_CONFIG);
    await adapter.init({ width: 640, height: 480, pixelRatio: 1 });
    harness.instances[0]!.triggerDeviceLost();
    await vi.waitFor(() => expect(adapter.getStatus().actual).toBe('webgl2'));

    harness.instances[1]!.triggerDeviceLost();

    await vi.waitFor(() => expect(adapter.getStatus()).toMatchObject({ actual: 'unavailable', running: false }));
    expect(harness.instances).toHaveLength(2);
    await expectDisposed(harness.instances[1]!);
    adapter.dispose();
  });

  it('marks a lost WebGL2 context unavailable without starting a recovery loop', async () => {
    const canvas = makeCanvas();
    const adapter = new ThreeRendererAdapter(canvas, { ...DEFAULT_CONFIG, backendPreference: 'webgl2' });
    await expect(adapter.init({ width: 640, height: 480, pixelRatio: 1 })).resolves.toBe('webgl2');

    const contextLost = new Event('webglcontextlost', { cancelable: true });
    canvas.dispatchEvent(contextLost);

    await vi.waitFor(() => expect(adapter.getStatus()).toMatchObject({ actual: 'unavailable', running: false }));
    expect(contextLost.defaultPrevented).toBe(true);
    expect(harness.instances).toHaveLength(1);
    await expectDisposed(harness.instances[0]!);
    adapter.dispose();
  });

  it('maps every nested runtime field into the shared pipeline, material, scene and camera', async () => {
    const config = cloneConfig(DEFAULT_CONFIG);
    Object.assign(config.simulation, { particleCount: 1000, speed: 2, spawnRadius: 37, lifetime: 11, particleSize: 7 });
    Object.assign(config.modes.attractor, { attractorStrength: 3, attractorRadius: 27, attractorDamping: 0.91 });
    Object.assign(config.rendering, { particleColor: '#123456', backgroundColor: '#234567', opacity: 0.4, additiveBlend: false });
    Object.assign(config.camera, { enabled: true, autoRotate: true, distance: 500 });
    const adapter = new ThreeRendererAdapter(makeCanvas(), config);
    await adapter.init({ width: 640, height: 480, pixelRatio: 1 });
    const frame = harness.instances[0]!.animationLoopValues.at(-1) as (time: number) => void;
    frame(1000);
    const buffers = harness.buffers[0]!;
    expect(buffers.count).toBe(1000);
    expect(buffers.uniforms.spawnRadius.value).toBe(37);
    expect(buffers.uniforms.lifetime.value).toBe(11);
    expect(buffers.uniforms.strength.value).toBe(3);
    expect(buffers.uniforms.radius.value).toBe(27);
    expect(buffers.uniforms.damping.value).toBe(0.91);
    const material = (harness.scene!.children[0] as import('three').Sprite).material as ParticleMaterial;
    expect(material.uniforms.baseColor.value.getHexString()).toBe('123456');
    expect(material.uniforms.particleSize.value).toBe(7);
    expect(material.uniforms.opacity.value).toBe(0.4);
    expect(material.transparent).toBe(true);
    expect(material.blending).toBe(1); // Three NormalBlending
    expect((harness.scene!.background as import('three').Color).getHexString()).toBe('234567');
    expect(harness.camera!.position.length()).toBe(500);
    expect(harness.camera!.far).toBeGreaterThan(500 + 37);
    expect(harness.controls[0]).toMatchObject({ enabled: true, autoRotate: true });

    // The caller's later mutation must not affect the adapter's snapshot.
    config.simulation.speed = 3;
    adapter.start();
    frame(1100);
    frame(2100);
    expect(buffers.uniforms.delta.value).toBeCloseTo(0.05 * 2); // clamp then multiply once
    adapter.dispose();
  });

  it('preserves inactive groups, selects the new group, and rebuilds/init-disposes only for count changes', async () => {
    const config = cloneConfig(DEFAULT_CONFIG);
    config.simulation.particleCount = 1000;
    const adapter = new ThreeRendererAdapter(makeCanvas(), config);
    await adapter.init({ width: 640, height: 480, pixelRatio: 1 });
    const buffers = harness.buffers[0]!;
    const dispose = vi.spyOn(buffers.positions.value, 'dispose');
    const next = cloneConfig(config);
    Object.assign(next.modes.vortex, { vortexStrength: 3.7, vortexDamping: 0.84 });
    adapter.applyConfig(next);
    expect(buffers.uniforms.strength.value).toBe(config.modes.attractor.attractorStrength);
    expect(harness.buffers).toHaveLength(1);
    next.mode = 'vortex';
    adapter.applyConfig(next);
    expect(buffers.uniforms.strength.value).toBe(3.7);
    expect(buffers.uniforms.vortexDamping.value).toBe(0.84);
    next.modes.attractor.attractorRadius = 39;
    adapter.applyConfig(next);
    expect(buffers.uniforms.radius.value).toBe(config.modes.attractor.attractorRadius);
    next.mode = 'attractor';
    adapter.applyConfig(next);
    expect(buffers.uniforms.radius.value).toBe(39);
    next.simulation.particleCount = 2000;
    adapter.applyConfig(next);
    expect(harness.buffers).toHaveLength(2);
    expect(harness.buffers[1]!.count).toBe(2000);
    expect(dispose).toHaveBeenCalledOnce();
    adapter.dispose();
  });

  it('releases every compute node of the replaced pipeline before initializing a paused count rebuild (#103)', async () => {
    // Three r186.1 caches compute programs by shader source. In the WebGL2
    // backend a cached program keeps the transform-feedback attributes of the
    // buffers it was first built for, so an undisposed kernel of the old
    // pipeline would make the replacement kernels write into the old buffers.
    const config = cloneConfig(DEFAULT_CONFIG);
    config.simulation.particleCount = 1000;
    const adapter = new ThreeRendererAdapter(makeCanvas(), config);
    await adapter.init({ width: 640, height: 480, pixelRatio: 1 });
    const frame = harness.instances[0]!.animationLoopValues.at(-1) as (time: number) => void;
    const oldBuffers = harness.buffers[0]!;

    adapter.start();
    frame(1000);
    frame(1016);
    const next = cloneConfig(config);
    next.mode = 'vortex';
    adapter.applyConfig(next);
    frame(1032);
    next.mode = 'attractor';
    adapter.applyConfig(next);
    frame(1048);
    adapter.pause();

    const oldNodes = [...new Set(harness.computeLog.map(entry => entry.node))];
    // init + attractor + vortex: switching back reuses the attractor kernel.
    expect(oldNodes).toHaveLength(3);
    expect(oldNodes).toContain(oldBuffers.initKernel);
    for (const node of oldNodes) {
      (node as import('three/webgpu').Node).addEventListener('dispose', () => harness.computeLog.push({ kind: 'dispose', node }));
    }

    next.simulation.particleCount = 2000;
    adapter.applyConfig(next);
    const newBuffers = harness.buffers[1]!;
    const firstNewCompute = harness.computeLog.findIndex(entry => entry.kind === 'compute' && entry.node === newBuffers.initKernel);
    expect(firstNewCompute).toBeGreaterThan(-1);
    for (const node of oldNodes) {
      const disposedAt = harness.computeLog.findIndex(entry => entry.kind === 'dispose' && entry.node === node);
      expect(disposedAt).toBeGreaterThan(-1);
      expect(disposedAt).toBeLessThan(firstNewCompute);
    }

    // Initialization does not depend on running a frame and keeps pause.
    expect(adapter.getStatus().running).toBe(false);
    const computedBeforeFrames = harness.computeLog.filter(entry => entry.kind === 'compute').length;
    frame(1064);
    frame(1080);
    expect(harness.computeLog.filter(entry => entry.kind === 'compute')).toHaveLength(computedBeforeFrames);

    // Resuming steps the replacement buffers' kernel, never an old one.
    adapter.start();
    frame(1096);
    const resumed = harness.computeLog.at(-1)!;
    expect(resumed.kind).toBe('compute');
    expect(oldNodes).not.toContain(resumed.node);
    expect(resumed.node).not.toBe(newBuffers.initKernel);
    adapter.dispose();
  });

  it('renders quiet paused frames on demand while continuing to update orbit controls', async () => {
    const config = cloneConfig(DEFAULT_CONFIG);
    config.simulation.particleCount = 1000;
    const adapter = new ThreeRendererAdapter(makeCanvas(), config);
    const target = { width: 640, height: 480, pixelRatio: 1 };
    await adapter.init(target);
    const renderer = harness.instances[0]!;
    const controls = harness.controls[0]!;
    const frame = renderer.animationLoopCallback!;
    frame(1000);
    const firstRender = renderer.renders;
    const computes = harness.computeLog.length;
    frame(1016);
    expect(renderer.renders).toBe(firstRender);
    expect(harness.computeLog).toHaveLength(computes);

    controls.dispatchEvent(new Event('change'));
    frame(1032);
    controls.update.mockImplementationOnce(() => controls.dispatchEvent(new Event('change')));
    frame(1048);
    frame(1064);
    expect(renderer.renders).toBe(firstRender + 2);

    const resized = { ...target, width: 800 };
    adapter.resize(resized);
    frame(1080);
    const next = cloneConfig(config);
    next.rendering.opacity = 0.5;
    adapter.applyConfig(next);
    frame(1096);
    adapter.reset();
    frame(1112);
    next.simulation.particleCount = 2000;
    adapter.applyConfig(next);
    frame(1128);
    expect(renderer.renders).toBe(firstRender + 6);
    expect(harness.computeLog.filter(e => e.kind === 'compute')).toHaveLength(computes + 2);

    adapter.applyVisualEffects({ ...DEFAULT_VISUAL_EFFECTS, colorMode: 'age' });
    frame(1144);
    frame(1160);
    expect(renderer.renders).toBe(firstRender + 7);
    expect(harness.computeLog.filter(e => e.kind === 'compute')).toHaveLength(computes + 2);

    adapter.start();
    frame(1176);
    frame(1192);
    expect(renderer.renders).toBe(firstRender + 9);
    adapter.dispose();
  });

  it('keeps the current pipeline when the replacement cannot be built (#103)', async () => {
    const config = cloneConfig(DEFAULT_CONFIG);
    config.simulation.particleCount = 1000;
    const adapter = new ThreeRendererAdapter(makeCanvas(), config);
    await adapter.init({ width: 640, height: 480, pixelRatio: 1 });
    const oldBuffers = harness.buffers[0]!;
    const disposeOld = vi.spyOn(oldBuffers.initKernel, 'dispose');
    const next = cloneConfig(config);
    next.simulation.particleCount = 1.5;
    expect(() => adapter.applyConfig(next)).toThrow(RangeError);
    expect(disposeOld).not.toHaveBeenCalled();
    expect(harness.buffers).toHaveLength(1);
    adapter.dispose();
  });

  it('updates material program state and camera radius without losing the orbit target/direction', async () => {
    const config = cloneConfig(DEFAULT_CONFIG);
    config.simulation.particleCount = 1000;
    config.rendering.opacity = 1;
    config.rendering.additiveBlend = false;
    const adapter = new ThreeRendererAdapter(makeCanvas(), config);
    await adapter.init({ width: 640, height: 480, pixelRatio: 1 });
    const frame = harness.instances[0]!.animationLoopValues.at(-1) as (time: number) => void;
    frame(1000);
    const material = (harness.scene!.children[0] as import('three').Sprite).material as ParticleMaterial;
    const version = material.version;
    const controls = harness.controls[0]!;
    controls.target.set(10, 3, 2);
    harness.camera!.position.set(40, 3, 2);
    const next = cloneConfig(config);
    next.camera = { enabled: false, autoRotate: true, distance: 5 };
    next.rendering.additiveBlend = true;
    next.rendering.opacity = 0.7;
    adapter.applyConfig(next);
    expect(material.blending).toBe(2); // Three AdditiveBlending
    expect(material.transparent).toBe(true);
    expect(material.uniforms.opacity.value).toBe(0.7);
    expect(material.version).toBeGreaterThan(version);
    expect(controls).toMatchObject({ enabled: false, autoRotate: false });
    expect(controls.target.toArray()).toEqual([10, 3, 2]);
    expect(harness.camera!.position.toArray()).toEqual([15, 3, 2]);
    next.simulation.speed = 2;
    adapter.applyConfig(next);
    expect(harness.camera!.position.toArray()).toEqual([15, 3, 2]);
    adapter.dispose();
    adapter.dispose();
    expect(controls.dispose).toHaveBeenCalledOnce();
  });

  it('applies the particle colour mode live and keeps it across a count rebuild', async () => {
    const config = cloneConfig(DEFAULT_CONFIG);
    config.simulation.particleCount = 1000;
    const adapter = new ThreeRendererAdapter(makeCanvas(), config);
    await adapter.init({ width: 640, height: 480, pixelRatio: 1 });
    const frame = harness.instances[0]!.animationLoopValues.at(-1) as (time: number) => void;
    frame(1000);
    const material = (harness.scene!.children[0] as import('three').Sprite).material as ParticleMaterial;
    const dispose = vi.spyOn(material, 'dispose');
    expect(material.uniforms.colorMode.value).toBe(0);

    adapter.applyVisualEffects?.({ ...DEFAULT_VISUAL_EFFECTS, bloomEnabled: true, colorMode: 'velocity' });
    expect(material.uniforms.colorMode.value).toBe(1);

    adapter.applyVisualEffects?.({ ...DEFAULT_VISUAL_EFFECTS, colorMode: 'age' });
    expect(material.uniforms.colorMode.value).toBe(2);

    const next = cloneConfig(config);
    next.simulation.particleCount = 2000;
    adapter.applyConfig(next);
    const rebuilt = (harness.scene!.children[0] as import('three').Sprite).material as ParticleMaterial;
    expect(rebuilt).not.toBe(material);
    expect(rebuilt.uniforms.colorMode.value).toBe(2);
    expect(dispose).toHaveBeenCalledOnce();
    adapter.dispose();
  });

  it('recovers with the latest nested config and disposes the old controls before replacing them', async () => {
    const config = cloneConfig(DEFAULT_CONFIG);
    config.simulation.particleCount = 1000;
    const canvas = makeCanvas();
    const remove = vi.spyOn(canvas, 'removeEventListener');
    const adapter = new ThreeRendererAdapter(canvas, config);
    await adapter.init({ width: 640, height: 480, pixelRatio: 1 });
    const controls = harness.controls[0]!;
    const next = cloneConfig(config);
    next.mode = 'vortex';
    next.modes.vortex.vortexStrength = 2.9;
    next.modes.vortex.vortexDamping = 0.85;
    next.simulation.spawnRadius = 44;
    next.camera.distance = 450;
    adapter.applyConfig(next);
    adapter.pause();
    harness.instances[0]!.triggerDeviceLost();
    await vi.waitFor(() => expect(adapter.getStatus()).toMatchObject({ actual: 'webgl2', running: false }));
    expect(controls.dispose).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledWith('webglcontextlost', expect.any(Function));
    expect(harness.controls).toHaveLength(2);
    expect(harness.buffers.at(-1)!.uniforms.strength.value).toBe(2.9);
    expect(harness.buffers.at(-1)!.uniforms.vortexDamping.value).toBe(0.85);
    expect(harness.buffers.at(-1)!.uniforms.spawnRadius.value).toBe(44);
    adapter.dispose();
    expect(harness.controls[1]!.dispose).toHaveBeenCalledOnce();
  });

});

describe('ThreeRendererAdapter visual effects and camera presets (#137)', () => {
  const fx = (patch: Partial<import('../../src/core/types/visual.ts').VisualEffectsState> = {}) => ({ ...DEFAULT_VISUAL_EFFECTS, ...patch });

  beforeEach(() => {
    harness.scenario = '';
    harness.buffers.length = 0;
    harness.controls.length = 0;
    harness.scene = null;
    harness.camera = null;
    harness.deferWebGLInit = false;
    harness.webGLInitStarted = false;
    harness.resolveWebGLInit = null;
    harness.timestampSupported = false;
    harness.deferTimestamps = false;
    harness.computeLog.length = 0;
    harness.instances.length = 0;
    harness.postProcessing.length = 0;
    harness.postProcessingBuildError = null;
    harness.postProcessingRenderError = null;
    vi.stubGlobal('navigator', { gpu: { requestAdapter: vi.fn(async () => ({})) } });
    vi.stubGlobal('document', {
      createElement: () => ({ className: '', textContent: '', setAttribute: vi.fn(), remove: vi.fn() }),
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function setup(canvas = makeCanvas()) {
    const config = cloneConfig(DEFAULT_CONFIG);
    config.simulation.particleCount = 1000;
    const adapter = new ThreeRendererAdapter(canvas, config);
    await adapter.init({ width: 640, height: 480, pixelRatio: 1 });
    const renderer = harness.instances.at(-1)!;
    let time = 1000;
    const frame = (): void => { time += 16; renderer.animationLoopCallback!(time); };
    frame();
    return { adapter, config, renderer, frame };
  }

  it('renders directly while bloom and trails are off (zero-cost bypass)', async () => {
    const { adapter, renderer, frame } = await setup();
    adapter.applyVisualEffects(fx({ colorMode: 'age' }));
    adapter.start();
    const before = renderer.renders;
    frame(); frame();
    expect(renderer.renders).toBe(before + 2);
    expect(harness.postProcessing).toHaveLength(0);
    adapter.dispose();
  });

  it('reports adapter capabilities and captures the rendered frame for coalesced callers', async () => {
    const canvas = makeCanvas();
    Object.assign(canvas, {
      width: 640,
      height: 480,
      toDataURL: vi.fn(() => 'data:image/png;base64,iVBORw0KGgo='),
    });
    const { adapter, frame } = await setup(canvas);
    expect(adapter.getVisualCapabilities()).toMatchObject({
      bloom: true, trails: true, colorModes: ['solid', 'velocity', 'age'],
      cameraPresets: ['orbit', 'top', 'side', 'closeup'], pngCapture: true,
    });
    const first = adapter.capturePng();
    const second = adapter.capturePng();
    frame();
    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual({ bytes: Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]), width: 640, height: 480 });
    expect(a).toBe(b);
    expect(canvas.toDataURL).toHaveBeenCalledOnce();
    adapter.dispose();
  });

  it('does not arm trail settling for a capture and cancels a pending capture on dispose', async () => {
    const canvas = makeCanvas();
    Object.assign(canvas, { width: 640, height: 480, toDataURL: vi.fn(() => 'data:image/png;base64,iVBORw0KGgo=') });
    const { adapter, frame } = await setup(canvas);
    adapter.applyVisualEffects(fx({ trailsEnabled: true }));
    const { trailSettleFrames } = await import('../../src/simulations/backend/visualEffects.ts');
    for (let i = 0; i < trailSettleFrames(0.92) + 1; i += 1) frame();
    const renders = harness.postProcessing[0]!.renders;
    const capture = adapter.capturePng();
    frame();
    await capture;
    frame();
    expect(harness.postProcessing[0]!.renders).toBe(renders + 1);

    const pending = adapter.capturePng();
    adapter.dispose();
    await expect(pending).rejects.toMatchObject({ reason: 'cancelled' });
  });

  it('reports post-processing unavailable when the adapter probe fails', async () => {
    const { adapter } = await setup();
    harness.postProcessingBuildError = new Error('unsupported pass');
    expect(adapter.getVisualCapabilities()).toMatchObject({ bloom: false, trails: false });
    expect(adapter.getVisualCapabilities()).toMatchObject({ bloom: false, trails: false });
    expect(harness.postProcessing).toHaveLength(0);
    adapter.dispose();
  });

  it('builds once per pass topology, updates uniforms in place and drops the pipeline when both effects are off', async () => {
    const { adapter, renderer, frame } = await setup();
    adapter.start();
    adapter.applyVisualEffects(fx({ bloomEnabled: true, bloomStrength: 1.5 }));
    expect(harness.postProcessing).toHaveLength(1);
    const bloom = harness.postProcessing[0]!;
    expect(bloom).toMatchObject({ key: 'bloom|', renderer: expect.anything() });
    const direct = renderer.renders;
    frame();
    expect(bloom.renders).toBe(1);
    expect(renderer.renders).toBe(direct);

    adapter.applyVisualEffects(fx({ bloomEnabled: true, bloomStrength: 2.5, bloomThreshold: 0.3 }));
    expect(harness.postProcessing).toHaveLength(1);
    expect(bloom.updates.at(-1)).toMatchObject({ bloomStrength: 2.5, bloomThreshold: 0.3 });

    adapter.applyVisualEffects(fx({ bloomEnabled: true, trailsEnabled: true }));
    expect(bloom.disposed).toBe(true);
    expect(harness.postProcessing.at(-1)).toMatchObject({ key: 'bloom|trails', disposed: false });

    adapter.applyVisualEffects(fx());
    expect(harness.postProcessing.at(-1)!.disposed).toBe(true);
    frame();
    expect(renderer.renders).toBe(direct + 1);
    adapter.dispose();
  });

  it('sanitizes view state instead of throwing (#152 contract)', async () => {
    const { adapter } = await setup();
    const material = (harness.scene!.children[0] as import('three').Sprite).material as ParticleMaterial;
    adapter.applyVisualEffects(fx({ trailsEnabled: true, trailsDamping: 0.5, colorMode: 'velocity' }));
    expect(harness.postProcessing[0]!.fx.trailsDamping).toBe(DEFAULT_VISUAL_EFFECTS.trailsDamping);
    expect(material.uniforms.colorMode.value).toBe(1);

    expect(() => adapter.applyVisualEffects(fx({
      trailsEnabled: true, trailsDamping: Number.NaN, bloomStrength: 9, colorMode: 'strobe' as 'solid',
    }))).not.toThrow();
    expect(harness.postProcessing[0]!.updates.at(-1)).toMatchObject({ trailsDamping: DEFAULT_VISUAL_EFFECTS.trailsDamping, bloomStrength: 1, colorMode: 'velocity' });
    expect(material.uniforms.colorMode.value).toBe(1);

    // The kept colour mode, not the rejected one, reaches a rebuilt material.
    const next = cloneConfig(DEFAULT_CONFIG);
    next.simulation.particleCount = 2000;
    adapter.applyConfig(next);
    const rebuilt = (harness.scene!.children[0] as import('three').Sprite).material as ParticleMaterial;
    expect(rebuilt.uniforms.colorMode.value).toBe(1);
    // A count rebuild keeps the post-processing pipeline; it does not read particle buffers.
    expect(harness.postProcessing).toHaveLength(1);
    adapter.dispose();
  });

  it('keeps drawing a paused frame with trails until the after-image settles, then stops', async () => {
    const { trailSettleFrames } = await import('../../src/simulations/backend/visualEffects.ts');
    const { adapter, frame } = await setup();
    adapter.applyVisualEffects(fx({ trailsEnabled: true, trailsDamping: 0.9 }));
    const trails = harness.postProcessing[0]!;
    for (let i = 0; i < 200; i += 1) frame();
    const settle = trailSettleFrames(0.9);
    // One frame for the edit, which also arms the settle window.
    expect(trails.renders).toBe(settle);
    for (let i = 0; i < 20; i += 1) frame();
    expect(trails.renders).toBe(settle);

    adapter.applyVisualEffects(fx({ trailsEnabled: false, bloomEnabled: true }));
    const bloom = harness.postProcessing[1]!;
    for (let i = 0; i < 20; i += 1) frame();
    // Bloom alone has no history: exactly one paused frame per edit.
    expect(bloom.renders).toBe(1);
    adapter.dispose();
  });

  it('restarts the trail settle window after orbit controls finish damping', async () => {
    const { adapter, frame } = await setup();
    adapter.applyVisualEffects(fx({ trailsEnabled: true, trailsDamping: 0.9 }));
    const trails = harness.postProcessing[0]!;
    const { trailSettleFrames } = await import('../../src/simulations/backend/visualEffects.ts');
    for (let i = 0; i < trailSettleFrames(0.9) + 2; i += 1) frame();
    const before = trails.renders;
    harness.controls.at(-1)!.dispatchEvent(new Event('end'));
    for (let i = 0; i < trailSettleFrames(0.98) + 2; i += 1) frame();
    expect(trails.renders - before).toBe(trailSettleFrames(0.98));
    adapter.dispose();
  });

  it('falls back to direct rendering when post-processing cannot be built or rendered', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { adapter, renderer, frame } = await setup();
    adapter.start();
    harness.postProcessingBuildError = new Error('node build failed');
    expect(() => adapter.applyVisualEffects(fx({ bloomEnabled: true }))).not.toThrow();
    expect(warn).toHaveBeenCalledOnce();
    const direct = renderer.renders;
    frame();
    expect(renderer.renders).toBe(direct + 1);
    // The failure is sticky for this renderer; later edits do not retry every call.
    harness.postProcessingBuildError = null;
    adapter.applyVisualEffects(fx({ bloomEnabled: true, trailsEnabled: true }));
    expect(harness.postProcessing).toHaveLength(0);
    adapter.dispose();

    const second = await setup();
    second.adapter.start();
    second.adapter.applyVisualEffects(fx({ bloomEnabled: true }));
    harness.postProcessingRenderError = new Error('render failed');
    const before = second.renderer.renders;
    expect(() => second.frame()).not.toThrow();
    expect(second.renderer.renders).toBe(before + 1);
    expect(harness.postProcessing[0]!.disposed).toBe(true);
    second.adapter.dispose();
  });

  it('disposes the pipeline with the renderer and rebuilds it with the same state after recovery (#52)', async () => {
    harness.deferWebGLInit = true;
    const { adapter, renderer } = await setup();
    adapter.start();
    adapter.applyVisualEffects(fx({ bloomEnabled: true, bloomStrength: 2 }));
    adapter.setCameraPreset('side');
    const first = harness.postProcessing[0]!;
    renderer.triggerDeviceLost();
    await vi.waitFor(() => expect(harness.webGLInitStarted).toBe(true));
    expect(first.disposed).toBe(true);
    harness.resolveWebGLInit!();
    await vi.waitFor(() => expect(adapter.getStatus()).toMatchObject({ actual: 'webgl2', running: true }));
    const rebuilt = harness.postProcessing.at(-1)!;
    expect(rebuilt).not.toBe(first);
    expect(rebuilt).toMatchObject({ key: 'bloom|', disposed: false, renderer: expect.anything() });
    expect(rebuilt.renderer).not.toBe(first.renderer);
    expect(rebuilt.fx.bloomStrength).toBe(2);
    // The preset is restored on the replacement camera without a transition.
    // Turn the effects off so the next frame draws directly and exposes the camera.
    adapter.applyVisualEffects(fx());
    expect(rebuilt.disposed).toBe(true);
    harness.instances.at(-1)!.animationLoopCallback!(5000);
    const position = harness.camera!.position;
    expect(position.x).toBeCloseTo(30, 5);
    expect(Math.hypot(position.y, position.z)).toBeLessThan(1e-6);
    adapter.dispose();
  });

  it('cancels stale capture and refreshes capabilities after WebGPU recovery', async () => {
    const canvas = makeCanvas();
    Object.assign(canvas, { width: 640, height: 480, toDataURL: vi.fn(() => 'data:image/png;base64,iVBORw0KGgo=') });
    const { adapter } = await setup(canvas);
    adapter.applyVisualEffects(fx({ bloomEnabled: true, trailsEnabled: true }));
    const oldPipeline = harness.postProcessing.at(-1)!;
    const staleCapture = adapter.capturePng();
    const staleRejection = staleCapture.catch(error => error);
    harness.instances[0]!.triggerDeviceLost();

    await vi.waitFor(() => expect(adapter.getStatus()).toMatchObject({ actual: 'webgl2', running: false }));
    expect(await staleRejection).toMatchObject({ reason: 'cancelled' });
    expect(oldPipeline.disposed).toBe(true);
    const replacementCanvas = harness.instances.at(-1)!.canvas!;
    Object.assign(replacementCanvas, {
      width: 640,
      height: 480,
      toDataURL: vi.fn(() => 'data:image/png;base64,iVBORw0KGgo='),
    });
    expect(adapter.getVisualCapabilities()).toMatchObject({
      bloom: true,
      trails: true,
      colorModes: ['solid', 'velocity', 'age'],
      cameraPresets: ['orbit', 'top', 'side', 'closeup'],
      pngCapture: true,
    });

    const freshCapture = adapter.capturePng();
    harness.instances.at(-1)!.animationLoopCallback!(5000);
    await expect(freshCapture).resolves.toMatchObject({
      bytes: Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
      width: 640,
      height: 480,
    });
    adapter.dispose();
  });

  it('enables orbit damping and eases camera presets while paused', async () => {
    const { adapter, renderer, frame } = await setup();
    const controls = harness.controls.at(-1)! as unknown as EventTarget & { enableDamping: boolean; dampingFactor: number; target: import('three').Vector3 };
    expect(controls).toMatchObject({ enableDamping: true, dampingFactor: 0.06 });
    const camera = harness.camera!;
    expect(camera.position.toArray()).toEqual([0, 0, 30]);

    adapter.setCameraPreset('top');
    const before = renderer.renders;
    frame(); frame();
    const midway = camera.position.clone();
    expect(midway.y).toBeGreaterThan(0);
    expect(midway.y).toBeLessThan(30);
    expect(midway.length()).toBeCloseTo(30, 5);
    for (let i = 0; i < 60; i += 1) frame();
    expect(camera.position.y).toBeCloseTo(30, 3);
    expect(Math.hypot(camera.position.x, camera.position.z)).toBeLessThan(0.05);
    const drawn = renderer.renders - before;
    // Paused: frames are drawn for the ~700 ms transition only.
    expect(drawn).toBeGreaterThan(2);
    for (let i = 0; i < 10; i += 1) frame();
    expect(renderer.renders - before).toBe(drawn);

    adapter.setCameraPreset('closeup');
    frame(); frame();
    controls.dispatchEvent(new Event('start'));
    const grabbed = camera.position.clone();
    for (let i = 0; i < 60; i += 1) frame();
    // A user gesture takes over: the transition stops where it was.
    expect(camera.position.toArray()).toEqual(grabbed.toArray());

    adapter.setCameraPreset('nowhere' as 'top');
    adapter.setCameraPreset('closeup');
    for (let i = 0; i < 60; i += 1) frame();
    expect(camera.position.length()).toBeCloseTo(12, 3);
    adapter.dispose();
    expect(() => adapter.setCameraPreset('orbit')).not.toThrow();
  });
});
