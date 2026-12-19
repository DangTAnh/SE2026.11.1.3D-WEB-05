/**
 * Shared TSL particle material (#136).
 *
 * One material tree serves both backends: the WebGPU backend reads the
 * `instancedArray` storage buffers directly, while the WebGL2 backend binds
 * them as vertex attributes. Values that the fragment stage needs are therefore
 * promoted to varyings in the vertex stage, so the same shader source works on
 * both backends without a second physics or rendering path.
 *
 * The physics kernels own positions, velocities and ages. This module only
 * reads them plus the shared `lifetime` uniform; it never writes GPU state.
 */
import {
  AdditiveBlending,
  Color,
  NormalBlending,
  PointsNodeMaterial,
} from 'three/webgpu';
import {
  clamp,
  mix,
  oneMinus,
  select,
  smoothstep,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
} from 'three/tsl';
import type { ColorMode } from '../../core/types/visual.ts';
import type { LabConfig } from '../../core/types/config.ts';
import type { ParticleBuffers } from './particleBuffers.ts';

/**
 * Largest TSL uniform value for each colour mode. The shader selects on this
 * number, so a mode switch only writes a uniform and never recompiles.
 */
export const COLOR_MODE_INDEX: Readonly<Record<ColorMode, number>> = Object.freeze({
  solid: 0,
  velocity: 1,
  age: 2,
});

/** Fade-in ends and fade-out starts at this fraction of `lifetime`. */
const FADE_IN_END = 0.08;
const FADE_OUT_START = 0.85;
/** Fragments within one 8-bit alpha step of clear must not occlude the cloud. */
const ALPHA_CUTOFF = 1 / 255;
/**
 * Spawned particles start at this fraction of full intensity instead of zero.
 * The initial position buffer is rendered while the preview is paused (and the
 * count-rebuild regression reads that frame), so a zero-alpha spawn would make
 * a freshly rebuilt cloud invisible. The ramp below still removes the abrupt
 * full-brightness pop on respawn.
 */
const SPAWN_INTENSITY = 0.25;
/**
 * Velocity magnitude that saturates the ramp. With the default strength and
 * damping the steady-state speed is close to the configured strength, so this
 * keeps typical particles in the middle of the ramp instead of clipping it.
 */
export const DEFAULT_VELOCITY_SCALE = 2.5;

function createUniforms(config: Readonly<LabConfig>, colorMode: ColorMode) {
  return {
    colorMode: uniform(COLOR_MODE_INDEX[colorMode]),
    baseColor: uniform(new Color(config.rendering.particleColor)),
    opacity: uniform(config.rendering.opacity),
    particleSize: uniform(config.simulation.particleSize),
    velocityScale: uniform(DEFAULT_VELOCITY_SCALE),
  };
}

export type ParticleMaterialUniforms = ReturnType<typeof createUniforms>;

/**
 * `PointsNodeMaterial` plus the uniform handles the adapter updates live.
 * Every mutator is safe to call while the simulation runs; only blending
 * changes force a program update.
 */
export interface ParticleMaterial extends PointsNodeMaterial {
  readonly uniforms: ParticleMaterialUniforms;
  setColorMode(mode: ColorMode): void;
  setVelocityScale(scale: number): void;
  applyConfig(config: Readonly<LabConfig>): void;
}

export function createParticleMaterial(
  buffers: ParticleBuffers,
  config: Readonly<LabConfig>,
  colorMode: ColorMode = 'solid',
): ParticleMaterial {
  const uniforms = createUniforms(config, colorMode);
  const baseColor = uniforms.baseColor.rgb;

  // The storage buffers are only readable as vertex attributes on WebGL2, so
  // the normalised age and speed cross the stage boundary as varyings.
  const lifeT = varying(
    clamp(buffers.ages.toAttribute().div(buffers.uniforms.lifetime), 0, 1),
    'vParticleLife',
  );
  const speedT = varying(
    clamp(buffers.velocities.toAttribute().length().div(uniforms.velocityScale), 0, 1),
    'vParticleSpeed',
  );

  // Smooth lifecycle envelope: spawn ramps from SPAWN_INTENSITY to full within
  // the first 8% of life, and fades out over the last 15% before respawn.
  const fadeIn = smoothstep(0, FADE_IN_END, lifeT).mul(1 - SPAWN_INTENSITY).add(SPAWN_INTENSITY);
  const fadeOut = oneMinus(smoothstep(FADE_OUT_START, 1, lifeT));
  const envelope = fadeIn.mul(fadeOut);

  // Circular energy glow: radius is 0 at the sprite centre and 1 at its edge;
  // the corners of the sprite quad are clipped by the alpha falloff.
  const radial = uv().sub(vec2(0.5)).length().mul(2);
  const halo = oneMinus(smoothstep(0.12, 1, radial));
  // Cubic falloff instead of pow(x, 5): same hot core, cheaper per fragment on
  // the software WebGL2 path.
  const coreBase = oneMinus(clamp(radial, 0, 1));
  const core = coreBase.mul(coreBase).mul(coreBase);

  const velocityColor = mix(
    mix(baseColor, vec3(0.16, 0.93, 1), smoothstep(0, 0.55, speedT)),
    vec3(1.35, 1.3, 1.2),
    smoothstep(0.55, 1, speedT),
  );
  const ageColor = mix(
    mix(vec3(0.55, 0.32, 1), vec3(0.16, 0.93, 1), smoothstep(0, 0.5, lifeT)),
    vec3(1, 0.55, 0.24),
    smoothstep(0.5, 1, lifeT),
  );
  // Per-particle shading and lifecycle alpha are constant across a sprite quad,
  // so both are resolved once per instance in the vertex stage. The fragment
  // stage only shapes the radial glow, which keeps software WebGL2 fill-bound
  // frames at the flat-colour baseline cost.
  const shade = varying(select(
    uniforms.colorMode.lessThan(0.5),
    baseColor,
    select(uniforms.colorMode.lessThan(1.5), velocityColor, ageColor),
  ), 'vParticleShade');
  const alive = varying(envelope, 'vParticleAlive');
  const color = mix(shade, vec3(1.35), core.mul(0.7));

  const additiveBlend = config.rendering.additiveBlend;
  const material = new PointsNodeMaterial({
    positionNode: buffers.positions.toAttribute(),
    sizeNode: vec2(uniforms.particleSize),
    sizeAttenuation: true,
    transparent: true,
    alphaTest: ALPHA_CUTOFF,
    // The cutoff rejects nearly clear fragments before depth writes. Keep
    // depth rejection for normal blending to bound overdraw in dense clouds.
    depthWrite: !additiveBlend,
    blending: additiveBlend ? AdditiveBlending : NormalBlending,
  }) as ParticleMaterial;
  material.name = 'Particle Material';
  material.colorNode = color;
  material.opacityNode = halo.mul(alive).mul(uniforms.opacity);

  Object.assign(material, {
    uniforms,
    setColorMode(mode: ColorMode): void {
      if (!(mode in COLOR_MODE_INDEX)) throw new TypeError(`Unknown colour mode: ${String(mode)}`);
      uniforms.colorMode.value = COLOR_MODE_INDEX[mode];
    },
    setVelocityScale(scale: number): void {
      if (!Number.isFinite(scale) || scale <= 0) {
        throw new TypeError('velocity scale must be a finite positive number');
      }
      uniforms.velocityScale.value = scale;
    },
    applyConfig(next: Readonly<LabConfig>): void {
      uniforms.baseColor.value.set(next.rendering.particleColor);
      uniforms.opacity.value = next.rendering.opacity;
      uniforms.particleSize.value = next.simulation.particleSize;
      const blending = next.rendering.additiveBlend ? AdditiveBlending : NormalBlending;
      const depthWrite = !next.rendering.additiveBlend;
      if (material.blending !== blending || material.depthWrite !== depthWrite) {
        material.blending = blending;
        material.depthWrite = depthWrite;
        material.needsUpdate = true;
      }
    },
  } satisfies Omit<ParticleMaterial, keyof PointsNodeMaterial>);

  return material;
}
