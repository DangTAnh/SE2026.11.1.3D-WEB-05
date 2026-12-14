import { Color, PerspectiveCamera, Scene, Sprite, WebGPURenderer } from 'three/webgpu';
import { cloneConfig, DEFAULT_CONFIG } from '../../../src/presets/preset.ts';
import { createParticleBuffers } from '../../../src/simulations/shared/particleBuffers.ts';
import { createParticleMaterial } from '../../../src/simulations/shared/particleMaterial.ts';

export async function renderParticleOverlap(forceWebGL: boolean) {
  const size = 256;
  const renderer = new WebGPURenderer({ forceWebGL, antialias: false });
  renderer.setSize(size, size);
  try {
    await renderer.init();
    const camera = new PerspectiveCamera(60, 1, 0.1, 100);
    camera.position.z = 8;
    const readback = new OffscreenCanvas(size, size).getContext('2d')!;
    const config = cloneConfig(DEFAULT_CONFIG);
    config.simulation.particleSize = 4;
    config.rendering.additiveBlend = false;
    const litPixels = (frontX: number, frontAge: number, switchBlend = false) => {
      const buffers = createParticleBuffers(2);
      buffers.positions.value.array.set([frontX, 0, 2, 0, 0, 0]);
      const lifetime = buffers.uniforms.lifetime.value;
      buffers.ages.value.array.set([frontAge * lifetime, lifetime / 2]);
      const material = createParticleMaterial(buffers, config);
      try {
        if (switchBlend) {
          const additive = cloneConfig(config);
          additive.rendering.additiveBlend = true;
          material.applyConfig(additive);
          material.applyConfig(config);
        }
        const scene = new Scene();
        scene.background = new Color(0);
        const particle = new Sprite(material);
        particle.count = buffers.count;
        scene.add(particle);
        renderer.render(scene, camera);
        readback.drawImage(renderer.domElement as HTMLCanvasElement, 0, 0);
        const { data } = readback.getImageData(0, 0, size, size);
        let lit = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] + data[i + 1] + data[i + 2] > 50) lit++;
        }
        return lit;
      } finally {
        material.dispose();
      }
    };
    const backend = renderer.backend as { isWebGPUBackend?: boolean; isWebGLBackend?: boolean };
    return {
      actual: backend.isWebGPUBackend ? 'webgpu' : backend.isWebGLBackend ? 'webgl2' : 'unknown',
      visible: litPixels(100, 1),
      behindExpired: litPixels(0, 1),
      behindFading: litPixels(0, 0.999, true),
    };
  } finally {
    renderer.dispose();
  }
}
