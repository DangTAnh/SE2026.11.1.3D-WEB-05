import { describe, expect, it } from 'vitest';
import { AdditiveBlending, NormalBlending } from 'three/webgpu';
import { DEFAULT_CONFIG, cloneConfig } from '../../src/presets/preset.ts';
import { createParticleBuffers } from '../../src/simulations/shared/particleBuffers.ts';
import {
  COLOR_MODE_INDEX,
  DEFAULT_VELOCITY_SCALE,
  createParticleMaterial,
} from '../../src/simulations/shared/particleMaterial.ts';
import type { ColorMode } from '../../src/core/types/visual.ts';

function makeMaterial() {
  const buffers = createParticleBuffers(8);
  return { buffers, material: createParticleMaterial(buffers, cloneConfig(DEFAULT_CONFIG)) };
}

describe('shared TSL particle material', () => {
  it('builds a soft, transparent material over the shared GPU buffers', () => {
    const { material } = makeMaterial();

    expect(material.isPointsNodeMaterial).toBe(true);
    expect(material.name).toBe('Particle Material');
    expect(material.positionNode).not.toBeNull();
    expect(material.sizeNode).not.toBeNull();
    expect(material.colorNode).not.toBeNull();
    expect(material.opacityNode).not.toBeNull();
    // Radial alpha is required for the glow; the quad must never be opaque.
    expect(material.transparent).toBe(true);
    expect(material.blending).toBe(NormalBlending);
    expect(material.depthTest).toBe(true);
    expect(material.depthWrite).toBe(true);
    expect(material.alphaTest).toBe(1 / 255);

    expect(material.uniforms.colorMode.value).toBe(COLOR_MODE_INDEX.solid);
    expect(material.uniforms.baseColor.value.getHexString()).toBe('6ce6ff');
    expect(material.uniforms.opacity.value).toBe(1);
    expect(material.uniforms.particleSize.value).toBe(2.5);
    expect(material.uniforms.velocityScale.value).toBe(DEFAULT_VELOCITY_SCALE);
  });

  it('updates colour, size, opacity and blending in place', () => {
    const { material } = makeMaterial();
    const version = material.version;
    const next = cloneConfig(DEFAULT_CONFIG);
    Object.assign(next.rendering, {
      particleColor: '#ff8800',
      opacity: 0.35,
      additiveBlend: true,
    });
    next.simulation.particleSize = 6;

    material.applyConfig(next);

    expect(material.uniforms.baseColor.value.getHexString()).toBe('ff8800');
    expect(material.uniforms.opacity.value).toBe(0.35);
    expect(material.uniforms.particleSize.value).toBe(6);
    expect(material.blending).toBe(AdditiveBlending);
    // Additive particles must not occlude each other through the depth buffer.
    expect(material.depthWrite).toBe(false);
    expect(material.transparent).toBe(true);
    expect(material.version).toBeGreaterThan(version);

    // Re-applying the same blending does not force another program update.
    const updatedVersion = material.version;
    material.applyConfig(next);
    expect(material.version).toBe(updatedVersion);

    next.rendering.additiveBlend = false;
    material.applyConfig(next);
    expect(material.blending).toBe(NormalBlending);
    expect(material.depthWrite).toBe(true);
    expect(material.alphaTest).toBe(1 / 255);
  });

  it('switches colour modes through a uniform without rebuilding the material', () => {
    const { material } = makeMaterial();
    const version = material.version;

    material.setColorMode('velocity');
    expect(material.uniforms.colorMode.value).toBe(COLOR_MODE_INDEX.velocity);
    material.setColorMode('age');
    expect(material.uniforms.colorMode.value).toBe(COLOR_MODE_INDEX.age);
    material.setColorMode('solid');
    expect(material.uniforms.colorMode.value).toBe(COLOR_MODE_INDEX.solid);
    // Only a uniform value changed, so no shader recompilation is requested.
    expect(material.version).toBe(version);

    expect(() => material.setColorMode('strobe' as ColorMode)).toThrow(TypeError);
    expect(material.uniforms.colorMode.value).toBe(COLOR_MODE_INDEX.solid);
  });

  it('validates the velocity ramp scale and disposes idempotently', () => {
    const { material } = makeMaterial();

    material.setVelocityScale(4);
    expect(material.uniforms.velocityScale.value).toBe(4);
    expect(() => material.setVelocityScale(0)).toThrow(TypeError);
    expect(() => material.setVelocityScale(-2)).toThrow(TypeError);
    expect(() => material.setVelocityScale(Number.NaN)).toThrow(TypeError);
    expect(material.uniforms.velocityScale.value).toBe(4);

    expect(() => material.dispose()).not.toThrow();
    expect(() => material.dispose()).not.toThrow();
  });
});
