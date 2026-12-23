import {
  Color,
  PerspectiveCamera,
  Sprite,
  Scene,
  Vector3,
} from 'three/webgpu';
import { WebGPURenderer } from 'three/webgpu';
import type { ActualBackend } from '../core/types/backend.ts';
import { MAX_GPU_MEASUREMENT_AGE_MS, type RendererPort, type RendererStatus, type RendererTarget } from '../core/renderer/RendererPort.ts';
import { CAMERA_PRESETS, DEFAULT_VISUAL_EFFECTS, EMPTY_VISUAL_CAPABILITIES, FrameCaptureError, type CameraPreset, type ColorMode, type FrameCapture, type VisualCapabilities, type VisualEffectsState } from '../core/types/visual.ts';
import { cloneConfig, type LabConfig } from '../presets/preset.ts';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createAttractorKernel } from './shared/attractorKernel.ts';
import { createVortexKernel } from './shared/vortexKernel.ts';
import { createParticleBuffers, type ParticleBuffers } from './shared/particleBuffers.ts';
import { createParticleMaterial, type ParticleMaterial } from './shared/particleMaterial.ts';
import { BackendUnavailableError, startBackend, type InitializedBackend } from './backend/fallback.ts';
import { resolveFreshComputeTime } from './backend/gpuTiming.ts';
import { FrameRate } from './backend/frameRate.ts';
import { createPostProcessing, type PostProcessing } from './backend/postProcessing.ts';
import {
  CAMERA_MAX_DISTANCE,
  CAMERA_MIN_DISTANCE,
  CAMERA_TRANSITION_MS,
  VISUAL_EFFECT_RANGES,
  cameraPresetPose,
  easeInOutCubic,
  isCameraPreset,
  needsPostProcessing,
  postProcessingKey,
  sanitizeVisualEffects,
  trailSettleFrames,
} from './backend/visualEffects.ts';

const MAX_FRAME_DELTA = 0.05;
/** OrbitControls inertia (#137). Damping needs `update()` every frame, which `#onFrame` already does. */
const ORBIT_DAMPING_FACTOR = 0.06;

interface CameraTween {
  fromTarget: Vector3;
  fromDirection: Vector3;
  fromDistance: number;
  toDirection: Vector3;
  toDistance: number;
  startedAt: number | null;
}
// At 60 FPS this samples about 6 times/second; the 2 s freshness window
// nominally covers scenes down to 5 FPS, allowing for asynchronous query resolve.
const GPU_TIMING_SAMPLE_INTERVAL_FRAMES = 10;
const THREE_NO_WEBGPU_ADAPTER_MESSAGE = 'THREE.WebGPUBackend: Unable to create WebGPU adapter.';

type ComputeKernel = ReturnType<typeof createAttractorKernel> | ReturnType<typeof createVortexKernel>;
type ModeKernels = Map<LabConfig['mode'], ComputeKernel>;

/** Three r186.1 emits this exact generic Error only when requestAdapter() returns null. */
function isThreeNoWebGpuAdapterError(error: unknown): boolean {
  return error instanceof Error && error.message === THREE_NO_WEBGPU_ADAPTER_MESSAGE;
}

/**
 * Identity of the compute workload whose GPU time `getStatus()` reports: every
 * config value the adapter feeds to the init/step kernels (count, mode, speed
 * via `delta`, spawn/lifetime uniforms and the active mode's uniforms).
 * Rendering, camera, particle size and the inactive mode group do not change
 * the measured compute pass. `backendPreference` is applied by `init()`, which
 * clears timing itself. This is not the collector's `configHash`.
 */
function computeWorkloadKey(config: Readonly<LabConfig>): string {
  const { simulation, mode, modes } = config;
  const active = mode === 'attractor'
    ? [modes.attractor.attractorStrength, modes.attractor.attractorRadius, modes.attractor.attractorDamping]
    : [modes.vortex.vortexStrength, modes.vortex.vortexDamping];
  return JSON.stringify([
    mode, simulation.particleCount, simulation.speed, simulation.spawnRadius, simulation.lifetime, ...active,
  ]);
}

function hasWebGpuApi(): boolean {
  if (typeof navigator === 'undefined') return false;
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter?: unknown } }).gpu;
  return typeof gpu?.requestAdapter === 'function';
}

/** Three.js implementation of the app-facing renderer contract. */
export class ThreeRendererAdapter implements RendererPort {
  #canvas: HTMLCanvasElement;
  #renderer: WebGPURenderer | null = null;
  #scene: Scene | null = null;
  #camera: PerspectiveCamera | null = null;
  #controls: OrbitControls | null = null;
  #controlsRoot: EventTarget | null = null;
  #material: ParticleMaterial | null = null;
  #points: Sprite | null = null;
  #buffers: ParticleBuffers | null = null;
  #colorMode: ColorMode = DEFAULT_VISUAL_EFFECTS.colorMode;
  /** Last accepted view state, sanitized. Survives rebuild, re-init staging and recovery. */
  #visualEffects: VisualEffectsState = { ...DEFAULT_VISUAL_EFFECTS };
  /** Built only while bloom or trails are on; `null` means direct rendering. */
  #postProcessing: PostProcessing | null = null;
  /** Set when building or rendering post-processing failed on this renderer; cleared with it. */
  #postProcessingFailed = false;
  #postProcessingAvailable = false;
  #capturePending: { resolve: (capture: FrameCapture) => void; reject: (error: FrameCaptureError) => void; waiters: Array<{ resolve: (capture: FrameCapture) => void; reject: (error: FrameCaptureError) => void }> } | null = null;
  /** Paused frames still owed so an after-image converges on the still scene. */
  #settleFrames = 0;
  #cameraPreset: CameraPreset | null = null;
  #cameraTween: CameraTween | null = null;
  #computeKernel: ComputeKernel | null = null;
  /** Kernels built for the current `#buffers`, one per mode, released with them. */
  #modeKernels: ModeKernels = new Map();
  #config: Readonly<LabConfig>;
  #actual: ActualBackend = 'unavailable';
  #requested: LabConfig['backendPreference'] = 'auto';
  #initGeneration = 0;
  #runtimeFallbackAttempted = false;
  #runtimeRecoveryInFlight = false;
  #runtimeRecoveryTask: Promise<void> | null = null;
  #deviceLossRenderer: WebGPURenderer | null = null;
  #initializingRenderer: WebGPURenderer | null = null;
  #readyRenderer: WebGPURenderer | null = null;
  #running = false;
  #needsRender = true;
  #requestFrame = (): void => { this.#needsRender = true; };
  #onControlsChange = (): void => { this.#requestFrame(); };
  #onControlsEnd = (): void => {
    this.#invalidateRender();
    // OrbitControls keeps applying damping after the pointer is released. Its
    // inertia can outlast the selected trail damping window, so leave the
    // after-image settling budget at the shared maximum until that motion ends.
    if (this.#postProcessing && this.#visualEffects.trailsEnabled) {
      this.#settleFrames = Math.max(
        this.#settleFrames,
        trailSettleFrames(VISUAL_EFFECT_RANGES.trailsDamping.max),
      );
    }
  };
  #invalidateRender = (): void => {
    this.#requestFrame();
    if (this.#postProcessing && this.#visualEffects.trailsEnabled) {
      this.#settleFrames = trailSettleFrames(this.#visualEffects.trailsDamping);
    }
  };
  /** A user gesture takes over from a preset transition. */
  #onControlsStart = (): void => { this.#cameraTween = null; };
  #runningIntent = false;
  #disposed = false;
  #frameRate = new FrameRate();
  #lastFrameAt = 0;
  #target: RendererTarget = { width: 1, height: 1, pixelRatio: 1 };
  #gpuTimingSupported = false;
  #gpuTimingAvailable = false;
  #gpuTimingInFlight = false;
  #gpuTimeMs: number | null = null;
  #gpuTimeSampledAt: number | null = null;
  #measurementGeneration = 0;
  #gpuTimingRequestId = 0;
  #computeFrames = 0;
  #unavailableNotice: HTMLElement | null = null;
  #onWebGLContextLost = (event: Event): void => {
    event.preventDefault();
    const renderer = this.#renderer ?? this.#initializingRenderer;
    if (!renderer) return;
    this.#deviceLossRenderer = renderer;
    if (this.#readyRenderer === renderer) {
      this.#scheduleRuntimeDeviceLoss(renderer, this.#initGeneration);
    }
  };

  constructor(canvas: HTMLCanvasElement, initialConfig: Readonly<LabConfig>) {
    this.#canvas = canvas;
    this.#config = cloneConfig(initialConfig);
    this.#requested = initialConfig.backendPreference;
    this.#canvas.addEventListener('webglcontextlost', this.#onWebGLContextLost);
  }

  async init(target: RendererTarget): Promise<ActualBackend> {
    if (this.#disposed) return 'unavailable';
    const generation = ++this.#initGeneration;
    if (this.#renderer) this.#releaseRenderer();
    this.#unavailableNotice?.remove();
    this.#unavailableNotice = null;
    this.#actual = 'unavailable';
    this.#running = false;
    this.#clearGpuTiming();
    this.#runningIntent = false;
    this.#runtimeFallbackAttempted = false;
    this.#runtimeRecoveryInFlight = false;
    this.#runtimeRecoveryTask = null;
    this.#deviceLossRenderer = null;
    this.#initializingRenderer = null;
    this.#readyRenderer = null;
    this.#requested = this.#config.backendPreference;
    this.#target = target;

    const started = await startBackend<WebGPURenderer>(
      this.#requested,
      {
        webgpu: async () => {
          try {
            return await this.#initializeRenderer(false, generation);
          } catch (error) {
            if (error instanceof BackendUnavailableError && this.#isInitActive(generation)) {
              this.#replaceCanvasForRecovery();
            }
            throw error;
          }
        },
        webgl2: () => this.#initializeRenderer(true, generation),
      },
    );
    if (!this.#isInitActive(generation)) return 'unavailable';
    if (this.#runtimeRecoveryTask) await this.#runtimeRecoveryTask;
    if (!this.#isInitActive(generation)) return 'unavailable';
    if (started.instance === null && this.#renderer === null) {
      this.#actual = 'unavailable';
      this.#showUnavailableNotice();
    }

    return this.#isInitActive(generation) ? this.#actual : 'unavailable';
  }
  async #initializeRenderer(forceWebGL: boolean, generation: number): Promise<InitializedBackend<WebGPURenderer>> {
    if (!this.#isInitActive(generation)) {
      throw new BackendUnavailableError('Renderer initialization is no longer active.');
    }

    if (!forceWebGL && !hasWebGpuApi()) {
      throw new BackendUnavailableError('WebGPU is not available in this browser.');
    }

    const options: ConstructorParameters<typeof WebGPURenderer>[0] = {
      canvas: this.#canvas,
      antialias: true,
      forceWebGL,
      trackTimestamp: true,
    };
    if (forceWebGL) {
      const context = this.#canvas.getContext('webgl2', {
        antialias: true,
        alpha: true,
        depth: true,
        stencil: false,
      });
      if (context === null) {
        throw new BackendUnavailableError('WebGL2 context is not available in this browser.');
      }
      options.context = context;
    }

    const renderer = new WebGPURenderer(options);
    this.#initializingRenderer = renderer;
    let rendererInitialized = false;
    let deviceLost = false;
    let rendererReady = false;
    const onDeviceLost = renderer.onDeviceLost;
    renderer.onDeviceLost = (info) => {
      deviceLost = true;
      onDeviceLost.call(renderer, info);
      if (rendererReady) {
        this.#deviceLossRenderer = renderer;
        this.#scheduleRuntimeDeviceLoss(renderer, generation);
      }
    };

    // WebGPURenderer otherwise catches every WebGPU init error and silently
    // switches to WebGL2. Keep classification here so unknown errors propagate.
    if (!forceWebGL) {
      (renderer as WebGPURenderer & { _getFallback: ((error: unknown) => unknown) | null })._getFallback = null;
    }

    try {
      try {
        await renderer.init();
        rendererInitialized = true;
      } catch (error) {
        if (deviceLost || (!forceWebGL && isThreeNoWebGpuAdapterError(error))) {
          throw new BackendUnavailableError('Renderer backend/device is unavailable.', { cause: error });
        }
        throw error;
      }
      if (this.#deviceLossRenderer === renderer) {
        throw new BackendUnavailableError('Renderer context was lost while initializing the backend.');
      }
      if (!this.#isInitActive(generation)) {
        throw new BackendUnavailableError('Renderer initialization was cancelled.');
      }

      const actual = this.#resolveActualBackend(renderer);
      if (actual === 'unavailable') {
        throw new BackendUnavailableError('Renderer initialized without a supported backend.');
      }
      this.#renderer = renderer;
      this.#actual = actual;
      this.#createScene();
      this.#createPipeline(this.#config.simulation.particleCount, this.#config);
      if (this.#buffers) {
        try {
          await renderer.compute(this.#buffers.initKernel);
        } catch (error) {
          if (deviceLost) {
            throw new BackendUnavailableError('Renderer device was lost while initializing the particle pipeline.', { cause: error });
          }
          throw error;
        }
      }
      if (this.#deviceLossRenderer === renderer) {
        throw new BackendUnavailableError('Renderer context was lost while initializing the particle pipeline.');
      }
      if (!this.#isInitActive(generation)) {
        throw new BackendUnavailableError('Renderer initialization was cancelled.');
      }

      this.#gpuTimingSupported = renderer.hasFeature('timestamp-query');
      try {
        await renderer.setAnimationLoop(this.#onFrame);
      } catch (error) {
        if (deviceLost) {
          throw new BackendUnavailableError('Renderer device was lost while starting its animation loop.', { cause: error });
        }
        throw error;
      }
      if (this.#deviceLossRenderer === renderer) {
        throw new BackendUnavailableError('Renderer context was lost while starting its animation loop.');
      }
      if (!this.#isInitActive(generation)) {
        throw new BackendUnavailableError('Renderer initialization was cancelled.');
      }
      if (deviceLost) {
        throw new BackendUnavailableError('Renderer device was lost before initialization completed.');
      }
      rendererReady = true;
      this.#readyRenderer = renderer;
      this.#initializingRenderer = null;
      this.#deviceLossRenderer = null;
      return { actual, instance: renderer };
    } catch (error) {
      if (this.#initializingRenderer === renderer) this.#initializingRenderer = null;
      if (this.#readyRenderer === renderer) this.#readyRenderer = null;
      if (this.#renderer === renderer) this.#clearRendererState();
      await this.#disposeRenderer(renderer, rendererInitialized);
      if (!(error instanceof BackendUnavailableError)) {
        console.error('Unexpected renderer initialization error.', error);
      }
      throw error;
    }
  }
  #isInitActive(generation: number): boolean {
    return !this.#disposed && generation === this.#initGeneration;
  }
  #resolveActualBackend(renderer: WebGPURenderer): ActualBackend {
    const backend = renderer.backend as { isWebGPUBackend?: boolean; isWebGLBackend?: boolean };
    if (backend.isWebGPUBackend === true) return 'webgpu';
    if (backend.isWebGLBackend === true) return 'webgl2';
    return 'unavailable';
  }

  async #disposeRenderer(renderer: WebGPURenderer, initialized = true): Promise<void> {
    if (!initialized) {
      // Three r186.1's Renderer.dispose() calls setAnimationLoop(null) without
      // awaiting it. Before successful init, that retries the rejected init and
      // leaks an unhandled rejection. The partial backend owns the only resources
      // created so far, so dispose it directly and finish before trying fallback.
      // This also completes before startBackend can construct WebGLBackend on the same canvas.
      try {
        await (renderer.backend as typeof renderer.backend & { dispose: () => Promise<void> }).dispose();
      } catch {
        // Keep cleanup best-effort; the original initialization error is reported.
      }
      return;
    }

    try {
      await renderer.setAnimationLoop(null);
    } catch {
      // Disposal must continue even if stopping the loop fails.
    }
    try {
      await renderer.dispose();
    } catch {
      // Cleanup errors must not replace the initialization/runtime error.
    }
  }
  #watchCompute(
    run: () => Promise<unknown> | undefined,
    renderer: WebGPURenderer,
    sampleGpuTime = false,
  ): boolean {
    const measurementGeneration = this.#measurementGeneration;
    const sampledAt = sampleGpuTime ? performance.now() : null;
    const submittedFrame = sampleGpuTime && this.#gpuTimingSupported ? renderer.info.frame : null;
    let task: Promise<unknown> | undefined;
    try {
      task = run();
    } catch {
      this.#handleComputeFailure(renderer);
      return false;
    }
    if (task) {
      void task.then(() => {
        if (sampleGpuTime && sampledAt !== null && submittedFrame !== null) {
          this.#resolveGpuTime(renderer, measurementGeneration, sampledAt, submittedFrame);
        }
      }).catch(() => this.#handleComputeFailure(renderer));
    } else if (sampleGpuTime && sampledAt !== null && submittedFrame !== null) {
      // Three r186's initialized compute() submits synchronously and returns
      // undefined; resolve its timestamp query after that submission too.
      this.#resolveGpuTime(renderer, measurementGeneration, sampledAt, submittedFrame);
    }
    return this.#renderer === renderer && !this.#disposed;
  }

  #resolveGpuTime(
    renderer: WebGPURenderer,
    measurementGeneration: number,
    sampledAt: number,
    submittedFrame: number,
  ): void {
    if (!this.#gpuTimingSupported
      || this.#gpuTimingInFlight
      || !this.#running
      || measurementGeneration !== this.#measurementGeneration
      || this.#renderer !== renderer
      || this.#disposed) return;
    this.#gpuTimingInFlight = true;
    const requestId = ++this.#gpuTimingRequestId;
    void resolveFreshComputeTime(renderer, submittedFrame)
      .then((durationMs) => {
        if (this.#renderer !== renderer || this.#disposed || !this.#running
          || measurementGeneration !== this.#measurementGeneration) return;
        if (durationMs !== undefined && durationMs !== null && Number.isFinite(durationMs) && durationMs > 0) {
          this.#gpuTimeMs = durationMs;
          this.#gpuTimingAvailable = true;
          // Age starts when the measured compute was submitted, not when the
          // asynchronous timestamp readback happens to finish.
          this.#gpuTimeSampledAt = sampledAt;
        } else {
          this.#gpuTimeMs = null;
          this.#gpuTimingAvailable = false;
          this.#gpuTimeSampledAt = null;
        }
      })
      .catch(() => {
        if (this.#renderer !== renderer || this.#disposed || !this.#running
          || measurementGeneration !== this.#measurementGeneration) return;
        this.#gpuTimeMs = null;
        this.#gpuTimingAvailable = false;
        this.#gpuTimeSampledAt = null;
      })
      .finally(() => {
        if (requestId === this.#gpuTimingRequestId) this.#gpuTimingInFlight = false;
      });
  }

  #handleComputeFailure(renderer: WebGPURenderer): void {
    if (this.#disposed || this.#renderer !== renderer || this.#deviceLossRenderer === renderer) return;
    this.#running = false;
    this.#actual = 'unavailable';
    this.#releaseRenderer();
    this.#showUnavailableNotice();
  }

  #scheduleRuntimeDeviceLoss(renderer: WebGPURenderer, generation: number): void {
    if (this.#runtimeRecoveryInFlight) return;
    this.#runtimeRecoveryTask = this.#handleRuntimeDeviceLoss(renderer, generation).catch((error: unknown) => {
      if (!this.#isInitActive(generation) || (this.#renderer && this.#renderer !== renderer && this.#readyRenderer === this.#renderer)) return;
      this.#runtimeRecoveryInFlight = false;
      this.#actual = 'unavailable';
      this.#running = false;
      if (this.#renderer) this.#releaseRenderer();
      this.#showUnavailableNotice('The renderer device or context was lost and recovery failed.');
      console.error('Runtime renderer recovery failed.', error);
    });
  }

  async #handleRuntimeDeviceLoss(renderer: WebGPURenderer, generation: number): Promise<void> {
    if (this.#disposed || !this.#isInitActive(generation) || this.#renderer !== renderer || this.#runtimeRecoveryInFlight) return;
    this.#runtimeRecoveryInFlight = true;
    const canFallback = this.#actual === 'webgpu' && !this.#runtimeFallbackAttempted;
    if (canFallback) this.#runtimeFallbackAttempted = true;

    this.#running = false;
    this.#actual = 'unavailable';
    this.#clearRendererState();
    await this.#disposeRenderer(renderer);

    if (!this.#isInitActive(generation)) {
      return;
    }

    if (!canFallback) {
      this.#showUnavailableNotice('The renderer device or context was lost. No further backend recovery is available.');
      this.#runtimeRecoveryInFlight = false;
      return;
    }

    try {
      this.#replaceCanvasForRecovery();
      await this.#initializeRenderer(true, generation);
      if (!this.#isInitActive(generation) || this.getStatus().actual !== 'webgl2' || !this.#renderer) return;
      this.#running = this.#runningIntent;
      if (this.#running) {
        this.#lastFrameAt = 0;
      }
      this.#unavailableNotice?.remove();
      this.#unavailableNotice = null;
    } catch (error) {
      if (!this.#isInitActive(generation) || (this.#renderer && this.#renderer !== renderer && this.#readyRenderer === this.#renderer)) return;
      this.#actual = 'unavailable';
      this.#running = false;
      if (this.#renderer) this.#releaseRenderer();
      this.#showUnavailableNotice('The WebGPU device was lost and WebGL2 recovery failed.');
      console.error('WebGL2 recovery after runtime device loss failed.', error);
    } finally {
      if (this.#isInitActive(generation)) this.#runtimeRecoveryInFlight = false;
    }
  }

  #replaceCanvasForRecovery(): void {
    const previousCanvas = this.#canvas;
    const parent = previousCanvas.parentElement;
    if (!parent) {
      throw new BackendUnavailableError('Cannot recover the renderer without an attached canvas host.');
    }

    const replacement = previousCanvas.cloneNode(true) as HTMLCanvasElement;
    previousCanvas.removeEventListener('webglcontextlost', this.#onWebGLContextLost);
    previousCanvas.replaceWith(replacement);
    this.#canvas = replacement;
    replacement.addEventListener('webglcontextlost', this.#onWebGLContextLost);
  }

  applyConfig(config: Readonly<LabConfig>): void {
    const countChanged = config.simulation.particleCount !== this.#config.simulation.particleCount;
    const modeChanged = config.mode !== this.#config.mode;
    const computeChanged = computeWorkloadKey(config) !== computeWorkloadKey(this.#config);
    const renderer = this.#renderer;

    if (countChanged && renderer) this.#createPipeline(config.simulation.particleCount, config);
    // A GPU time measured for the previous compute workload must not be
    // reported for the new one (#97). Advancing the measurement generation
    // also rejects a timestamp query that is still in flight.
    if (computeChanged) this.#clearGpuTiming();
    const distanceChanged = config.camera.distance !== this.#config.camera.distance;
    this.#config = cloneConfig(config);
    this.#updateUniforms();
    this.#updateAppearance(config, distanceChanged);
    this.#invalidateRender();

    if (renderer && countChanged && this.#buffers) {
      this.#frameRate.invalidate();
      this.#watchCompute(() => renderer.compute(this.#buffers!.initKernel), renderer);
    } else if (renderer && modeChanged) {
      this.#selectComputeKernel();
    }
  }
  /**
   * Applies runtime view state: particle colour mode (TV2 material, #136) and
   * bloom/trails post-processing (#137). Values are sanitized first, so an
   * unsupported colour mode or a non-finite number keeps the previous value
   * instead of throwing, as the port contract requires.
   */
  applyVisualEffects(fx: Readonly<VisualEffectsState>): void {
    if (this.#disposed) return;
    const next = sanitizeVisualEffects(fx, this.#visualEffects);
    this.#visualEffects = next;
    this.#colorMode = next.colorMode;
    this.#material?.setColorMode(next.colorMode);
    this.#syncPostProcessing();
    this.#invalidateRender();
  }

  /**
   * Moves the camera to a named view with an eased transition. The preset is
   * kept, so runtime recovery (#52) restores it on the new camera.
   */
  setCameraPreset(preset: CameraPreset): void {
    if (this.#disposed || !isCameraPreset(preset)) return;
    this.#cameraPreset = preset;
    this.#beginCameraPreset(preset, true);
  }

  getVisualCapabilities(): VisualCapabilities {
    const renderer = this.#renderer;
    if (this.#disposed || !renderer || !this.#readyRenderer || !this.#scene || !this.#camera) {
      return EMPTY_VISUAL_CAPABILITIES;
    }
    if (!this.#postProcessingFailed && !this.#postProcessingAvailable) {
      try {
        const probe = createPostProcessing(renderer, this.#scene, this.#camera, {
          ...this.#visualEffects, bloomEnabled: true, trailsEnabled: true,
        });
        probe.dispose();
        this.#postProcessingAvailable = true;
      } catch {
        this.#postProcessingFailed = true;
      }
    }
    return {
      bloom: this.#postProcessingAvailable,
      trails: this.#postProcessingAvailable,
      colorModes: this.#material ? ['solid', 'velocity', 'age'] : [],
      cameraPresets: this.#controls ? CAMERA_PRESETS : [],
      pngCapture: typeof renderer.domElement.toDataURL === 'function',
    };
  }

  capturePng(): Promise<FrameCapture> {
    if (this.#disposed) return Promise.reject(new FrameCaptureError('cancelled'));
    const renderer = this.#renderer;
    if (!renderer || !this.#readyRenderer) return Promise.reject(new FrameCaptureError('unavailable'));
    if (typeof renderer.domElement.toDataURL !== 'function') return Promise.reject(new FrameCaptureError('unsupported'));
    if (this.#capturePending) return new Promise((resolve, reject) => {
      this.#capturePending!.waiters.push({ resolve, reject });
    });
    const promise = new Promise<FrameCapture>((resolve, reject) => {
      this.#capturePending = { resolve, reject, waiters: [] };
    });
    this.#requestFrame();
    return promise;
  }

  start(): void {
    if (this.#disposed) return;
    if (this.#runtimeRecoveryInFlight) {
      this.#runningIntent = true;
      return;
    }
    if (this.#actual === 'unavailable') return;
    this.#runningIntent = true;
    this.#running = true;
    this.#lastFrameAt = 0;
    this.#frameRate.invalidate();
  }

  pause(): void {
    this.#runningIntent = false;
    this.#running = false;
    this.#clearGpuTiming();
    this.#frameRate.invalidate();
    this.#invalidateRender();
  }

  resize(target: RendererTarget): void {
    this.#target = target;
    this.#resize();
  }

  reset(): void {
    if (!this.#renderer || this.#disposed) return;
    this.#clearGpuTiming();
    this.#frameRate.invalidate();
    if (this.#buffers) this.#watchCompute(() => this.#renderer!.compute(this.#buffers!.initKernel), this.#renderer);
    this.#invalidateRender();
  }

  getStatus(): RendererStatus {
    const now = performance.now();
    const measurementAgeMs = this.#gpuTimeSampledAt === null
      ? null
      : now - this.#gpuTimeSampledAt;
    const gpuTimingAvailable = this.#gpuTimingAvailable
      && this.#gpuTimeMs !== null
      && measurementAgeMs !== null
      && Number.isFinite(measurementAgeMs)
      && measurementAgeMs >= 0
      && measurementAgeMs <= MAX_GPU_MEASUREMENT_AGE_MS;
    return {
      requested: this.#requested,
      actual: this.#actual,
      running: this.#running,
      gpuTimingAvailable,
      measurementAgeMs,
      ...this.#frameRate.status(now),
      gpuTimeMs: gpuTimingAvailable ? this.#gpuTimeMs : null,
    };
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#running = false;
    this.#runningIntent = false;
    this.#canvas.removeEventListener('webglcontextlost', this.#onWebGLContextLost);
    this.#releaseRenderer();
    this.#unavailableNotice?.remove();
    this.#unavailableNotice = null;
  }

  #createScene(): void {
    const renderer = this.#renderer;
    if (!renderer) return;

    const scene = new Scene();
    const camera = new PerspectiveCamera(55, this.#target.width / this.#target.height, 0.1, 200);
    camera.position.set(0, 0, this.#config.camera.distance);
    camera.lookAt(new Vector3(0, 0, 0));
    this.#scene = scene;
    this.#camera = camera;
    this.#controlsRoot = this.#canvas.getRootNode();
    this.#controls = new OrbitControls(camera, this.#canvas);
    this.#controls.addEventListener('change', this.#onControlsChange);
    this.#controls.addEventListener('start', this.#onControlsStart);
    this.#controls.addEventListener('end', this.#onControlsEnd);
    this.#controls.enableDamping = true;
    this.#controls.dampingFactor = ORBIT_DAMPING_FACTOR;
    this.#invalidateRender();
    this.#controls.minDistance = CAMERA_MIN_DISTANCE;
    this.#controls.maxDistance = CAMERA_MAX_DISTANCE;
    this.#updateAppearance(this.#config, true);
    if (this.#cameraPreset) this.#beginCameraPreset(this.#cameraPreset, false);
    renderer.setPixelRatio(this.#target.pixelRatio);
    renderer.setSize(this.#target.width, this.#target.height, false);
    this.#syncPostProcessing();
  }

  /**
   * Builds, updates or drops the post-processing pipeline for the current view
   * state. Topology changes rebuild; strength/radius/threshold/damping only
   * write uniforms. With bloom and trails both off nothing is kept, so the
   * frame renders the scene directly at the pre-#137 cost.
   */
  #syncPostProcessing(): void {
    const fx = this.#visualEffects;
    const current = this.#postProcessing;
    if (!needsPostProcessing(fx) || this.#postProcessingFailed) {
      this.#disposePostProcessing();
      return;
    }
    if (current && current.key === postProcessingKey(fx)) {
      current.update(fx);
      return;
    }
    this.#disposePostProcessing();
    const renderer = this.#renderer;
    const scene = this.#scene;
    const camera = this.#camera;
    if (!renderer || !scene || !camera) return;
    try {
      this.#postProcessing = createPostProcessing(renderer, scene, camera, fx);
      this.#postProcessingAvailable = true;
    } catch (error) {
      this.#postProcessingAvailable = false;
      this.#failPostProcessing(error);
    }
  }

  #disposePostProcessing(): void {
    const postProcessing = this.#postProcessing;
    this.#postProcessing = null;
    this.#settleFrames = 0;
    try { postProcessing?.dispose(); } catch { /* Disposal is best effort. */ }
  }

  /** Falls back to direct rendering for the rest of this renderer's life. */
  #failPostProcessing(error: unknown): void {
    this.#postProcessingFailed = true;
    this.#postProcessingAvailable = false;
    this.#disposePostProcessing();
    console.warn('Post-processing is unavailable on this renderer; drawing without bloom/trails.', error);
  }

  #present(renderer: WebGPURenderer, scene: Scene, camera: PerspectiveCamera): void {
    const postProcessing = this.#postProcessing;
    if (postProcessing) {
      try {
        postProcessing.render();
        this.#resolveCapture(renderer);
        return;
      } catch (error) {
        this.#failPostProcessing(error);
      }
    }
    renderer.render(scene, camera);
    this.#resolveCapture(renderer);
  }

  #resolveCapture(renderer: WebGPURenderer): void {
    const pending = this.#capturePending;
    if (!pending || this.#renderer !== renderer) return;
    this.#capturePending = null;
    try {
      const dataUrl = renderer.domElement.toDataURL('image/png');
      const comma = dataUrl.indexOf(',');
      if (comma < 0 || !dataUrl.startsWith('data:image/png;base64,')) throw new Error('Invalid PNG data URL');
      const binary = atob(dataUrl.slice(comma + 1));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const capture = { bytes, width: renderer.domElement.width, height: renderer.domElement.height };
      pending.resolve(capture);
      for (const waiter of pending.waiters) waiter.resolve(capture);
    } catch {
      const error = new FrameCaptureError('unavailable');
      pending.reject(error);
      for (const waiter of pending.waiters) waiter.reject(error);
    }
  }

  #cancelCapture(): void {
    const pending = this.#capturePending;
    this.#capturePending = null;
    if (!pending) return;
    const error = new FrameCaptureError('cancelled');
    pending.reject(error);
    for (const waiter of pending.waiters) waiter.reject(error);
  }

  #beginCameraPreset(preset: CameraPreset, animate: boolean): void {
    const camera = this.#camera;
    const controls = this.#controls;
    if (!camera || !controls) return;
    const pose = cameraPresetPose(preset, this.#config.camera.distance);
    const toDirection = new Vector3(...pose.direction);
    if (!animate) {
      this.#cameraTween = null;
      controls.target.set(0, 0, 0);
      camera.position.copy(toDirection.multiplyScalar(pose.distance));
      controls.update(0);
      this.#invalidateRender();
      return;
    }
    // Drop leftover inertia so the transition is not fought by an old drag.
    controls.enableDamping = false;
    controls.update(0);
    controls.enableDamping = true;
    const offset = camera.position.clone().sub(controls.target);
    const fromDistance = offset.length();
    this.#cameraTween = {
      fromTarget: controls.target.clone(),
      fromDirection: fromDistance > 0 ? offset.divideScalar(fromDistance) : new Vector3(0, 0, 1),
      fromDistance: fromDistance > 0 ? fromDistance : pose.distance,
      toDirection,
      toDistance: pose.distance,
      startedAt: null,
    };
    this.#invalidateRender();
  }

  /** Advances an eased preset transition; requests a frame while it runs. */
  #stepCameraTween(time: number): void {
    const tween = this.#cameraTween;
    const camera = this.#camera;
    const controls = this.#controls;
    if (!tween || !camera || !controls) return;
    if (tween.startedAt === null) tween.startedAt = time;
    const progress = (time - tween.startedAt) / CAMERA_TRANSITION_MS;
    const k = easeInOutCubic(progress);
    const direction = tween.fromDirection.clone().lerp(tween.toDirection, k);
    if (direction.lengthSq() < 1e-8) direction.copy(tween.toDirection);
    direction.normalize();
    const distance = tween.fromDistance + (tween.toDistance - tween.fromDistance) * k;
    controls.target.copy(tween.fromTarget).multiplyScalar(1 - k);
    camera.position.copy(controls.target).add(direction.multiplyScalar(distance));
    if (progress >= 1) this.#cameraTween = null;
    this.#invalidateRender();
  }

  #createPipeline(count: number, config: Readonly<LabConfig>): void {
    if (!Number.isInteger(count) || count <= 0) throw new RangeError('Particle count must be a positive integer.');
    const scene = this.#scene;
    if (!this.#renderer || !scene) throw new Error('Renderer scene is not initialized.');

    let buffers: ParticleBuffers | null = null;
    let material: ParticleMaterial | null = null;
    let points: Sprite | null = null;
    let computeKernel: ComputeKernel | null = null;
    try {
      buffers = createParticleBuffers(count);
      material = createParticleMaterial(buffers, config, this.#colorMode);
      points = new Sprite(material);
      points.count = count;
      computeKernel = config.mode === 'attractor'
        ? createAttractorKernel(buffers)
        : createVortexKernel(buffers);
      scene.add(points);
    } catch (error) {
      if (points) scene.remove(points);
      this.#disposePipeline(material, buffers, computeKernel ? new Map([[config.mode, computeKernel]]) : new Map());
      throw error;
    }

    const previousPoints = this.#points;
    const previousMaterial = this.#material;
    const previousBuffers = this.#buffers;
    const previousKernels = this.#modeKernels;
    this.#points = points;
    this.#material = material;
    this.#buffers = buffers;
    this.#computeKernel = computeKernel;
    this.#modeKernels = new Map([[config.mode, computeKernel]]);
    this.#updateUniforms(buffers, config);

    // Release the replaced compute nodes before any replacement kernel is
    // submitted (#103). Three r186.1 caches compute programs by shader source
    // and the WebGL2 backend stores the transform-feedback attributes on that
    // cached program. The replacement shaders have identical source, so while
    // an old kernel still holds the program, the new init/step kernels would
    // write into the old buffers and leave the rendered positions at zero.
    if (previousPoints) scene.remove(previousPoints);
    this.#disposePipeline(previousMaterial, previousBuffers, previousKernels);
  }

  #updateUniforms(
    buffers: ParticleBuffers | null = this.#buffers,
    config: Readonly<LabConfig> = this.#config,
  ): void {
    if (!buffers) return;
    const { uniforms } = buffers;
    uniforms.spawnRadius.value = config.simulation.spawnRadius;
    uniforms.lifetime.value = config.simulation.lifetime;
    uniforms.delta.value = 0;
    // Only the active group's values reach the running kernel. Inactive groups
    // remain in the config snapshot for the next mode switch and preset export.
    if (config.mode === 'attractor') {
      uniforms.strength.value = config.modes.attractor.attractorStrength;
      uniforms.radius.value = config.modes.attractor.attractorRadius;
      uniforms.damping.value = config.modes.attractor.attractorDamping;
    } else {
      uniforms.strength.value = config.modes.vortex.vortexStrength;
      uniforms.vortexDamping.value = config.modes.vortex.vortexDamping;
    }
  }

  #selectComputeKernel(): void {
    const buffers = this.#buffers;
    if (!buffers) return;
    const { mode } = this.#config;
    // Reuse one kernel per mode for the current buffers so every compute node
    // that holds a shared program is tracked and released with its buffers.
    let kernel = this.#modeKernels.get(mode);
    if (!kernel) {
      kernel = mode === 'attractor' ? createAttractorKernel(buffers) : createVortexKernel(buffers);
      this.#modeKernels.set(mode, kernel);
    }
    this.#computeKernel = kernel;
  }

  #onFrame = (time: number): void => {
    const renderer = this.#renderer;
    const scene = this.#scene;
    const camera = this.#camera;
    const buffers = this.#buffers;
    if (!renderer || !scene || !camera || this.#disposed) return;

    if (this.#running) {
      const rawDelta = this.#lastFrameAt === 0 ? 0 : (time - this.#lastFrameAt) / 1000;
      const delta = Math.min(MAX_FRAME_DELTA, Math.max(0, rawDelta));
      if (buffers) {
        buffers.uniforms.delta.value = delta * this.#config.simulation.speed;
        if (this.#computeKernel) {
          this.#computeFrames += 1;
          const sampleGpuTime = this.#computeFrames % GPU_TIMING_SAMPLE_INTERVAL_FRAMES === 0;
          if (!this.#watchCompute(() => renderer.compute(this.#computeKernel!), renderer, sampleGpuTime)) return;
        }
      }
    }

    const controlsDelta = this.#lastFrameAt === 0 ? 0 : Math.min(MAX_FRAME_DELTA, Math.max(0, (time - this.#lastFrameAt) / 1000));
    this.#stepCameraTween(time);
    this.#controls?.update(controlsDelta);
    this.#lastFrameAt = time;
    const settling = this.#settleFrames > 0;
    if (this.#running || this.#needsRender || settling) {
      this.#needsRender = false;
      if (settling) this.#settleFrames -= 1;
      this.#present(renderer, scene, camera);
      if (this.#running && this.#renderer === renderer) {
        this.#frameRate.recordFrame(time, performance.now());
      }
    }
  };

  #updateAppearance(config: Readonly<LabConfig>, distanceChanged: boolean): void {
    const { rendering, camera, simulation } = config;
    if (this.#scene) this.#scene.background = new Color(rendering.backgroundColor);
    this.#material?.applyConfig(config);
    const controls = this.#controls;
    const view = this.#camera;
    if (!controls || !view) return;
    controls.enabled = camera.enabled;
    controls.autoRotate = camera.enabled && camera.autoRotate;
    if (distanceChanged) {
      this.#cameraTween = null;
      const direction = view.position.clone().sub(controls.target);
      if (direction.lengthSq() === 0) direction.set(0, 0, 1);
      view.position.copy(controls.target).add(direction.normalize().multiplyScalar(camera.distance));
    }
    // Reserve clipping space for the entire allowed orbit/zoom range, not just
    // the imported distance, so wheel zoom cannot move the camera past far.
    view.far = 500 + 2 * Math.max(simulation.spawnRadius, config.mode === 'attractor' ? config.modes.attractor.attractorRadius : 0);
    view.updateProjectionMatrix();
    controls.update(0);
  }

  #resize(): void {
    this.#invalidateRender();
    this.#renderer?.setPixelRatio(this.#target.pixelRatio);
    this.#renderer?.setSize(this.#target.width, this.#target.height, false);
    if (this.#camera) {
      this.#camera.aspect = this.#target.width / this.#target.height;
      this.#camera.updateProjectionMatrix();
    }
  }

  #disposePipeline(material: ParticleMaterial | null, buffers: ParticleBuffers | null, kernels: ModeKernels): void {
    // Compute nodes first: their dispose releases renderer pipelines/programs
    // that still reference the attributes disposed below.
    for (const kernel of kernels.values()) kernel.dispose();
    buffers?.initKernel.dispose();
    material?.dispose();
    buffers?.positions.value.dispose();
    buffers?.velocities.value.dispose();
    buffers?.ages.value.dispose();
    buffers?.seeds.value.dispose();
  }

  #geometryAndMaterialDispose(): void {
    const material = this.#material;
    const buffers = this.#buffers;
    const kernels = this.#modeKernels;
    this.#material = null;
    this.#points = null;
    this.#buffers = null;
    this.#computeKernel = null;
    this.#modeKernels = new Map();
    this.#disposePipeline(material, buffers, kernels);
  }

  #releaseRenderer(): void {
    const renderer = this.#renderer;
    if (renderer) void this.#disposeRenderer(renderer);
    this.#clearRendererState();
  }

  #clearRendererState(): void {
    const controls = this.#controls;
    controls?.removeEventListener('change', this.#onControlsChange);
    this.#cancelCapture();
    controls?.removeEventListener('start', this.#onControlsStart);
    controls?.removeEventListener('end', this.#onControlsEnd);
    this.#disposePostProcessing();
    this.#postProcessingFailed = false;
    this.#postProcessingAvailable = false;
    this.#cameraTween = null;
    controls?.dispose();
    if (controls && this.#controlsRoot) {
      // Three r186.1 disconnect() recomputes canvas.getRootNode(). A session
      // commit detaches the previous canvas before disposing its adapter, so
      // that root is no longer the Document used by connect(). Remove both
      // bound interceptors from the captured registration root as well.
      const interceptors = controls as OrbitControls & {
        _interceptControlDown: EventListener;
        _interceptControlUp: EventListener;
      };
      this.#controlsRoot.removeEventListener('keydown', interceptors._interceptControlDown, { capture: true });
      this.#controlsRoot.removeEventListener('keyup', interceptors._interceptControlUp, { capture: true });
    }
    this.#controls = null;
    this.#controlsRoot = null;
    this.#geometryAndMaterialDispose();
    this.#renderer = null;
    this.#readyRenderer = null;
    this.#initializingRenderer = null;
    this.#deviceLossRenderer = null;
    this.#scene = null;
    this.#camera = null;
    this.#buffers = null;
    this.#computeKernel = null;
    this.#gpuTimingSupported = false;
    this.#clearGpuTiming();
    this.#computeFrames = 0;
    this.#frameRate.invalidate();
    this.#lastFrameAt = 0;
  }

  #clearGpuTiming(): void {
    this.#measurementGeneration += 1;
    this.#gpuTimingRequestId += 1;
    this.#gpuTimingAvailable = false;
    this.#gpuTimingInFlight = false;
    this.#gpuTimeMs = null;
    this.#gpuTimeSampledAt = null;
  }

  #showUnavailableNotice(message = 'No supported renderer could be initialized in this browser.'): void {
    const notice = document.createElement('div');
    notice.className = 'renderer-unavailable';
    notice.setAttribute('role', 'status');
    notice.textContent = message;
    this.#canvas.insertAdjacentElement('afterend', notice);
    this.#unavailableNotice = notice;
  }
}
