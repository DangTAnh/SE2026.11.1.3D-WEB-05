/**
 * Deterministic browser harness for #169: exercises the real shared TSL
 * particle material (`createParticleMaterial`) on a real `WebGPURenderer`,
 * with the real bloom pipeline (`createPostProcessing`) when requested.
 *
 * Every scenario writes known positions, velocities and ages straight into the
 * shared buffers, so the matrix does not depend on simulation timing. Frames are
 * read back through a 2D canvas so the same measurement works on WebGPU and the
 * forced WebGL2 backend; the actual backend is read from the renderer itself.
 */
import {
  AdditiveBlending,
  Color,
  NormalBlending,
  PerspectiveCamera,
  Scene,
  Sprite,
  Vector3,
  WebGPURenderer,
} from 'three/webgpu';
import type { ColorMode } from '../../../src/core/types/visual.ts';
import { DEFAULT_VISUAL_EFFECTS } from '../../../src/core/types/visual.ts';
import { DEFAULT_CONFIG, cloneConfig } from '../../../src/presets/preset.ts';
import { createPostProcessing, type PostProcessing } from '../../../src/simulations/backend/postProcessing.ts';
import { createParticleBuffers } from '../../../src/simulations/shared/particleBuffers.ts';
import { createParticleMaterial, type ParticleMaterial } from '../../../src/simulations/shared/particleMaterial.ts';

export type MatrixBackend = 'webgl2' | 'webgpu';
export type ActualMatrixBackend = MatrixBackend | 'unavailable';

export interface InitResult {
  requested: MatrixBackend;
  actual: ActualMatrixBackend;
  error?: string;
}

export interface RegionMetrics {
  pixels: number;
  lit: number;
  light: number;
  mean: [number, number, number];
  brightness: number;
  maxDelta: number;
  coreContrastPixels: number;
}

export interface RegionSample {
  label: string;
  x: number;
  metrics: RegionMetrics;
}

export interface SceneMetrics {
  requestedBackend: MatrixBackend;
  actualBackend: ActualMatrixBackend;
  colorMode: ColorMode;
  additiveBlend: boolean;
  bloom: boolean;
  opacity: number;
  width: number;
  height: number;
  background: [number, number, number];
  lit: number;
  light: number;
  maxDelta: number;
  material: {
    blending: 'normal' | 'additive' | 'unknown';
    depthWrite: boolean;
  };
  regions: RegionSample[];
  png?: string;
}

export interface MatrixCellOptions {
  colorMode: ColorMode;
  additiveBlend: boolean;
  bloom: boolean;
  includePng?: boolean;
}

export interface FadeStripOptions {
  additiveBlend: boolean;
  includePng?: boolean;
}

export interface BlendOverlapOptions {
  additiveBlend: boolean;
  includePng?: boolean;
}

export interface ParticleMaterialMatrixHarness {
  init(backend: MatrixBackend): Promise<InitResult>;
  renderMatrix(options: MatrixCellOptions): Promise<SceneMetrics>;
  renderFadeStrip(options: FadeStripOptions): Promise<SceneMetrics>;
  renderBlendOverlap(options: BlendOverlapOptions): Promise<SceneMetrics>;
  dispose(): void;
}

declare global {
  interface Window {
    matrix: ParticleMaterialMatrixHarness;
  }
}

const WIDTH = 480;
const HEIGHT = 360;
const CAMERA_Z = 10;
const PARTICLE_SIZE = 5;
const PARTICLE_COLOR = '#ff3b3b';
const LIT_THRESHOLD = 30;

type Vec3 = readonly [number, number, number];

const MATRIX_X = [-3.4, 0, 3.4] as const;
const MATRIX_AGES = [0.5, 0.5, 0.92] as const;
const MATRIX_VELOCITIES: readonly Vec3[] = [
  [0, 0, 0],
  [4, 0, 0], // magnitude 4 > DEFAULT_VELOCITY_SCALE (2.5) -> saturated speed ramp
  [0, 0, 0],
];
const MATRIX_LABELS = ['left', 'center', 'right'] as const;

const FADE_X = [-6, -4, -2, 0, 2, 4, 6] as const;
const FADE_AGES = [0, 0.04, 0.5, 0.85, 0.92, 0.99, 1] as const;
const FADE_LABELS = ['0', '0.04', '0.5', '0.85', '0.92', '0.99', '1'] as const;

const host = document.querySelector<HTMLElement>('#host')!;
let renderer: WebGPURenderer | null = null;
let requestedBackend: MatrixBackend = 'webgl2';
let actualBackend: ActualMatrixBackend = 'unavailable';

function row(xs: readonly number[]): Vec3[] {
  return xs.map(x => [x, 0, 0] as const);
}

function zeros(count: number): Vec3[] {
  return Array.from({ length: count }, () => [0, 0, 0] as const);
}

function detectBackend(instance: WebGPURenderer): ActualMatrixBackend {
  const backend = instance.backend as { isWebGPUBackend?: boolean; isWebGLBackend?: boolean };
  if (backend.isWebGPUBackend === true) return 'webgpu';
  if (backend.isWebGLBackend === true) return 'webgl2';
  return 'unavailable';
}

function emptyMetrics(pixels: number): RegionMetrics {
  return { pixels, lit: 0, light: 0, mean: [0, 0, 0], brightness: 0, maxDelta: 0, coreContrastPixels: 0 };
}

function measureRegions(
  data: Uint8ClampedArray,
  background: readonly [number, number, number],
  centers: ReadonlyArray<{ label: string; x: number }>,
): { totalLit: number; totalLight: number; maxDelta: number; regions: RegionSample[] } {
  const [bgR, bgG, bgB] = background;
  const bounds = [0];
  for (let i = 1; i < centers.length; i += 1) {
    bounds.push(Math.max(0, Math.min(WIDTH, Math.round((centers[i - 1]!.x + centers[i]!.x) / 2))));
  }
  bounds.push(WIDTH);

  let totalLit = 0;
  let totalLight = 0;
  let maxDelta = 0;
  for (let i = 0; i < WIDTH * HEIGHT; i += 1) {
    const offset = i * 4;
    const delta = Math.abs(data[offset]! - bgR) + Math.abs(data[offset + 1]! - bgG) + Math.abs(data[offset + 2]! - bgB);
    if (delta >= LIT_THRESHOLD) totalLit += 1;
    totalLight += delta;
    if (delta > maxDelta) maxDelta = delta;
  }

  const regions: RegionSample[] = centers.map((center, index) => {
    const from = bounds[index]!;
    const to = bounds[index + 1]!;
    let lit = 0;
    let light = 0;
    let maxRegionDelta = 0;
    let coreContrastPixels = 0;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    for (let y = 0; y < HEIGHT; y += 1) {
      for (let x = from; x < to; x += 1) {
        const offset = (y * WIDTH + x) * 4;
        const r = data[offset]!;
        const g = data[offset + 1]!;
        const b = data[offset + 2]!;
        const delta = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
        // The fixture puts all particles on y = 0. Look for detail around
        // the projected core so a bright stripe alone cannot pass.
        if (Math.abs(x - center.x) <= 40 && Math.abs(y - HEIGHT / 2) <= 40) {
          const below = offset + 4 * WIDTH * 4;
          const verticalContrast = Math.abs(r - data[below]!)
            + Math.abs(g - data[below + 1]!) + Math.abs(b - data[below + 2]!);
          if (verticalContrast >= LIT_THRESHOLD) coreContrastPixels++;
        }
        light += delta;
        if (delta > maxRegionDelta) maxRegionDelta = delta;
        if (delta >= LIT_THRESHOLD) {
          lit += 1;
          sumR += r;
          sumG += g;
          sumB += b;
        }
      }
    }
    const metrics: RegionMetrics = lit === 0
      ? { ...emptyMetrics((to - from) * HEIGHT), light, maxDelta: maxRegionDelta }
      : {
          pixels: (to - from) * HEIGHT,
          lit,
          light,
          mean: [sumR / lit, sumG / lit, sumB / lit],
          brightness: (sumR + sumG + sumB) / lit,
          maxDelta: maxRegionDelta,
          coreContrastPixels,
        };
    return { label: center.label, x: center.x, metrics };
  });

  return { totalLit, totalLight, maxDelta, regions };
}

async function renderScene(options: {
  colorMode: ColorMode;
  additiveBlend: boolean;
  bloom: boolean;
  positions: readonly Vec3[];
  velocities: readonly Vec3[];
  ageFractions: readonly number[];
  labels: readonly string[];
  opacity?: number;
  includePng?: boolean;
}): Promise<SceneMetrics> {
  if (!renderer) throw new Error('Particle material matrix harness is not initialized.');
  const count = options.ageFractions.length;
  if (options.positions.length !== count || options.velocities.length !== count || options.labels.length !== count) {
    throw new Error('positions, velocities, ageFractions and labels must have the same length.');
  }

  const config = cloneConfig(DEFAULT_CONFIG);
  config.simulation.particleSize = PARTICLE_SIZE;
  config.rendering.particleColor = PARTICLE_COLOR;
  config.rendering.additiveBlend = options.additiveBlend;
  config.rendering.opacity = options.opacity ?? 1;

  const buffers = createParticleBuffers(count);
  const positions = options.positions.flatMap(value => [...value]);
  const velocities = options.velocities.flatMap(value => [...value]);
  buffers.positions.value.array.set(positions);
  buffers.velocities.value.array.set(velocities);
  const lifetime = config.simulation.lifetime;
  buffers.uniforms.lifetime.value = lifetime;
  buffers.ages.value.array.set(options.ageFractions.map(fraction => fraction * lifetime));

  const camera = new PerspectiveCamera(60, WIDTH / HEIGHT, 0.1, 100);
  camera.position.set(0, 0, CAMERA_Z);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  const centers = options.positions.map((position, index) => {
    const projected = new Vector3(position[0], position[1], position[2]).project(camera);
    return { label: options.labels[index]!, x: (projected.x * 0.5 + 0.5) * WIDTH };
  });

  const scene = new Scene();
  scene.background = new Color(config.rendering.backgroundColor);
  const material: ParticleMaterial = createParticleMaterial(buffers, config, options.colorMode);
  const materialInfo: SceneMetrics['material'] = {
    blending: material.blending === AdditiveBlending ? 'additive'
      : material.blending === NormalBlending ? 'normal' : 'unknown',
    depthWrite: material.depthWrite,
  };
  const points = new Sprite(material);
  points.count = count;
  scene.add(points);

  const readback = document.createElement('canvas');
  readback.width = WIDTH;
  readback.height = HEIGHT;
  const context = readback.getContext('2d', { willReadFrequently: true })!;
  let postProcessing: PostProcessing | null = null;
  try {
    if (options.bloom) {
      postProcessing = createPostProcessing(renderer, scene, camera, {
        ...DEFAULT_VISUAL_EFFECTS,
        colorMode: options.colorMode,
        bloomEnabled: true,
        bloomStrength: 2,
        bloomRadius: 0.4,
        bloomThreshold: 0,
        trailsEnabled: false,
      });
      postProcessing.render();
    } else {
      renderer.render(scene, camera);
    }
    context.drawImage(renderer.domElement, 0, 0, WIDTH, HEIGHT);
    const image = context.getImageData(0, 0, WIDTH, HEIGHT);
    const background: [number, number, number] = [image.data[0]!, image.data[1]!, image.data[2]!];
    const measured = measureRegions(image.data, background, centers);
    const png = options.includePng ? readback.toDataURL('image/png') : undefined;
    return {
      requestedBackend,
      actualBackend,
      colorMode: options.colorMode,
      additiveBlend: options.additiveBlend,
      bloom: options.bloom,
      opacity: config.rendering.opacity,
      width: WIDTH,
      height: HEIGHT,
      background,
      lit: measured.totalLit,
      light: measured.totalLight,
      maxDelta: measured.maxDelta,
      material: materialInfo,
      regions: measured.regions,
      ...(png ? { png } : {}),
    };
  } finally {
    scene.remove(points);
    try { postProcessing?.dispose(); } catch { /* Disposal is best effort. */ }
    material.dispose();
    buffers.positions.value.dispose();
    buffers.velocities.value.dispose();
    buffers.ages.value.dispose();
    buffers.seeds.value.dispose();
    readback.width = 0;
    readback.height = 0;
  }
}

function disposeRenderer(): void {
  const current = renderer;
  renderer = null;
  actualBackend = 'unavailable';
  host.replaceChildren();
  try { current?.dispose(); } catch { /* Disposal is best effort. */ }
}

window.matrix = {
  async init(backend) {
    disposeRenderer();
    requestedBackend = backend;
    const canvas = document.createElement('canvas');
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    canvas.style.width = `${WIDTH}px`;
    canvas.style.height = `${HEIGHT}px`;
    host.replaceChildren(canvas);
    const candidate = new WebGPURenderer({ canvas, forceWebGL: backend === 'webgl2', antialias: false });
    try {
      candidate.setPixelRatio(1);
      candidate.setSize(WIDTH, HEIGHT, false);
      await candidate.init();
    } catch (error) {
      try { candidate.dispose(); } catch { /* Disposal is best effort. */ }
      host.replaceChildren();
      renderer = null;
      actualBackend = 'unavailable';
      return {
        requested: backend,
        actual: 'unavailable',
        error: error instanceof Error ? error.message : String(error),
      };
    }
    renderer = candidate;
    actualBackend = detectBackend(candidate);
    return { requested: backend, actual: actualBackend };
  },
  renderMatrix(options) {
    return renderScene({
      colorMode: options.colorMode,
      additiveBlend: options.additiveBlend,
      bloom: options.bloom,
      positions: row(MATRIX_X),
      velocities: MATRIX_VELOCITIES,
      ageFractions: MATRIX_AGES,
      labels: MATRIX_LABELS,
      includePng: options.includePng,
    });
  },
  renderFadeStrip(options) {
    return renderScene({
      colorMode: 'solid',
      additiveBlend: options.additiveBlend,
      bloom: false,
      positions: row(FADE_X),
      velocities: zeros(FADE_X.length),
      ageFractions: FADE_AGES,
      labels: FADE_LABELS,
      includePng: options.includePng,
    });
  },
  renderBlendOverlap(options) {
    return renderScene({
      colorMode: 'solid',
      additiveBlend: options.additiveBlend,
      bloom: false,
      positions: [[0, 0, 0], [0, 0, 0]],
      velocities: [[0, 0, 0], [0, 0, 0]],
      ageFractions: [0.5, 0.5],
      labels: ['overlap', 'overlap'],
      opacity: 0.5,
      includePng: options.includePng,
    });
  },
  dispose() {
    disposeRenderer();
  },
};
