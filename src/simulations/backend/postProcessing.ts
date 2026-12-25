/**
 * TSL post-processing for the particle preview (#137): bloom and after-image
 * trails over one scene pass. The same node graph runs on the WebGPU backend
 * and on the WebGL2 backend (`forceWebGL`); there is no second render path.
 *
 * The adapter builds this only while bloom or trails are enabled. With both
 * off it renders the scene directly, so the plain path and its benchmark
 * numbers carry no post-processing cost. Compute timestamp queries are not
 * touched: GPU timing stays compute-only (INV-1).
 */
import { RenderPipeline, type Node, type PerspectiveCamera, type Scene, type WebGPURenderer } from 'three/webgpu';
import { pass, uniform } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { afterImage } from 'three/addons/tsl/display/AfterImageNode.js';
import type { VisualEffectsState } from '../../core/types/visual.ts';
import { postProcessingKey } from './visualEffects.ts';

export interface PostProcessing {
  /** Pass topology this pipeline was built for; see `postProcessingKey`. */
  readonly key: string;
  /** Writes uniform-only values (strength, radius, threshold, damping). No rebuild. */
  update(fx: Readonly<VisualEffectsState>): void;
  render(): void;
  dispose(): void;
}

/**
 * Builds the pipeline for the enabled passes. Render targets follow the
 * renderer's drawing-buffer size on every frame, so `resize` needs no rebuild.
 */
export function createPostProcessing(
  renderer: WebGPURenderer,
  scene: Scene,
  camera: PerspectiveCamera,
  fx: Readonly<VisualEffectsState>,
): PostProcessing {
  const scenePass = pass(scene, camera);
  const sceneColor = scenePass.getTextureNode('output');
  const damping = uniform(fx.trailsDamping);
  const trails = fx.trailsEnabled ? afterImage(sceneColor, damping) : null;
  // AfterImageNode is a vec4 TempNode at runtime; its declaration omits the
  // node-chaining surface, so widen it to the node type TSL operators expect.
  const image = (trails ?? sceneColor) as unknown as Node<'vec4'>;
  // Bloom reads the scene pass so its glow does not smear with the trails.
  const glow = fx.bloomEnabled ? bloom(sceneColor, fx.bloomStrength, fx.bloomRadius, fx.bloomThreshold) : null;

  const pipeline = new RenderPipeline(renderer, glow ? image.add(glow) : image);
  const key = postProcessingKey(fx);

  return {
    key,
    update(next) {
      damping.value = next.trailsDamping;
      if (glow) {
        glow.strength.value = next.bloomStrength;
        glow.radius.value = next.bloomRadius;
        glow.threshold.value = next.bloomThreshold;
      }
    },
    render() {
      // The adapter reports compute time only (INV-1) and never resolves render
      // timestamps. The passes here nest renders, and on the WebGL2 backend a
      // nested render can begin a TIME_ELAPSED query while another is active
      // (`INVALID_OPERATION: beginQuery`). Render queries are therefore off for
      // the post-processing passes; compute queries are untouched.
      const backend = renderer.backend as { trackTimestamp?: boolean };
      const tracking = backend.trackTimestamp;
      backend.trackTimestamp = false;
      try {
        pipeline.render();
      } finally {
        backend.trackTimestamp = tracking;
      }
    },
    dispose() {
      glow?.dispose();
      trails?.dispose();
      scenePass.dispose();
      pipeline.dispose();
    },
  };
}
