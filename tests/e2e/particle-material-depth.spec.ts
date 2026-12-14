import { expect, test } from '@playwright/test';
import { probeCapabilities } from './support/capabilities.ts';

for (const backend of ['webgl2', 'webgpu'] as const) {
  test('a fading particle does not erase the glow behind it on ' + backend, async ({ page }) => {
    const available = await probeCapabilities(page);
    test.skip(!available[backend], backend + ' is unavailable in this Chromium instance');
    const result = await page.evaluate(async forceWebGL => {
      const url = '/tests/e2e/fixtures/particle-material-depth.ts';
      const { renderParticleOverlap }: typeof import('./fixtures/particle-material-depth.ts') = await import(url);
      return renderParticleOverlap(forceWebGL);
    }, backend === 'webgl2');
    expect(result.actual).toBe(backend);
    expect(result.visible).toBeGreaterThan(100);
    expect(result.behindExpired).toBe(result.visible);
    expect(result.behindFading).toBeGreaterThanOrEqual(result.visible * 0.95);
  });
}
