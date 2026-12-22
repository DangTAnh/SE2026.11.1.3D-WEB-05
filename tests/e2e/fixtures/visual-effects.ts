/**
 * Browser harness for #137: drives the production `ThreeRendererAdapter`
 * (no mocks) and counts what the renderer actually draws.
 *
 * - `sceneDraws` counts `renderer.render(scene, …)` calls whose first argument
 *   is a `Scene`: one per presented frame, with or without post-processing
 *   (the scene pass renders the scene once).
 * - `allDraws` also counts the full-screen quads that post-processing renders.
 *   Direct rendering therefore has `allDraws === sceneDraws`, which is how the
 *   zero-cost bypass is observed without reading private adapter state.
 */
import { WebGPURenderer, type Camera, type Object3D, type Scene } from 'three/webgpu';
import { ThreeRendererAdapter } from '../../../src/simulations/rendererAdapter.ts';
import { DEFAULT_CONFIG, cloneConfig, type LabConfig } from '../../../src/presets/preset.ts';
import type { RendererStatus } from '../../../src/core/renderer/RendererPort.ts';
import { DEFAULT_VISUAL_EFFECTS, type CameraPreset, type FrameCapture, type VisualEffectsState } from '../../../src/core/types/visual.ts';

export interface DrawCounts { sceneDraws: number; allDraws: number }

export interface VisualEffectsHarness {
  init(options: { backend: LabConfig['backendPreference']; count?: number }): Promise<RendererStatus>;
  /** Merges into the last applied state and marks the next scene draw. */
  applyVisualEffects(patch: Partial<VisualEffectsState>): void;
  setCameraPreset(preset: CameraPreset): void;
  start(): void;
  pause(): void;
  /** Resolves after the scene draw requested by the last edit. */
  presented(): Promise<void>;
  capturePng(): Promise<FrameCapture>;
  animationFrames(n: number): Promise<void>;
  /** Waits until no scene draw happens for `quietFrames` animation frames. */
  idle(quietFrames?: number, timeoutMs?: number): Promise<number>;
  draws(): DrawCounts;
  camera(): { position: [number, number, number]; distance: number };
  status(): RendererStatus;
  dispose(): void;
}

declare global {
  interface Window { fx: VisualEffectsHarness }
}

let sceneDraws = 0;
let allDraws = 0;
let mark = 0;
let lastCamera: Camera | null = null;
const nativeRender = WebGPURenderer.prototype.render;
WebGPURenderer.prototype.render = function patchedRender(this: WebGPURenderer, scene: Object3D, camera: Camera) {
  const result = nativeRender.call(this, scene, camera);
  allDraws += 1;
  if ((scene as Scene).isScene === true) {
    sceneDraws += 1;
    lastCamera = camera;
  }
  return result;
};

const host = document.querySelector<HTMLElement>('#host')!;
let adapter: ThreeRendererAdapter | null = null;
let effects: VisualEffectsState = { ...DEFAULT_VISUAL_EFFECTS };

function nextFrame(): Promise<number> {
  return new Promise(resolve => requestAnimationFrame(resolve));
}

function required(): ThreeRendererAdapter {
  if (!adapter) throw new Error('Adapter is not initialized.');
  return adapter;
}

window.fx = {
  async init({ backend, count = 3000 }) {
    const config = cloneConfig(DEFAULT_CONFIG);
    config.simulation.particleCount = count;
    config.backendPreference = backend;
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    canvas.style.width = '640px';
    canvas.style.height = '480px';
    host.replaceChildren(canvas);
    effects = { ...DEFAULT_VISUAL_EFFECTS };
    adapter = new ThreeRendererAdapter(canvas, config);
    adapter.applyConfig(config);
    mark = sceneDraws + 1;
    await adapter.init({ width: 640, height: 480, pixelRatio: 1 });
    return adapter.getStatus();
  },
  applyVisualEffects(patch) {
    effects = { ...effects, ...patch };
    mark = sceneDraws + 1;
    required().applyVisualEffects(effects);
  },
  setCameraPreset(preset) {
    mark = sceneDraws + 1;
    required().setCameraPreset(preset);
  },
  start() { required().start(); },
  pause() { mark = sceneDraws + 1; required().pause(); },
  async presented() {
    const started = performance.now();
    while (sceneDraws < mark) {
      if (performance.now() - started > 30_000) throw new Error(`Expected scene draw ${mark}, saw ${sceneDraws}.`);
      await nextFrame();
    }
  },
  capturePng: () => required().capturePng(),
  async animationFrames(n) {
    for (let i = 0; i < n; i += 1) await nextFrame();
  },
  async idle(quietFrames = 10, timeoutMs = 30_000) {
    const started = performance.now();
    let last = sceneDraws;
    let quiet = 0;
    while (quiet < quietFrames) {
      if (performance.now() - started > timeoutMs) throw new Error(`Renderer kept drawing (${sceneDraws} scene draws).`);
      await nextFrame();
      if (sceneDraws === last) quiet += 1;
      else { quiet = 0; last = sceneDraws; }
    }
    return sceneDraws;
  },
  draws: () => ({ sceneDraws, allDraws }),
  camera() {
    if (!lastCamera) throw new Error('No scene has been drawn yet.');
    const { x, y, z } = lastCamera.position;
    return { position: [x, y, z], distance: Math.hypot(x, y, z) };
  },
  status: () => required().getStatus(),
  dispose() {
    adapter?.dispose();
    adapter = null;
    lastCamera = null;
  },
};
