import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_VISUAL_EFFECTS, type VisualEffectsState } from '../../src/core/types/visual.ts';
import { probeCapabilities } from './support/capabilities.ts';

// The fixture has a real adapter and no HUD over the canvas. Measure compositor
// pixels, since a non-preserved WebGL drawing buffer may be empty after present.
async function frame(page: Page, effects?: Partial<VisualEffectsState>) {
  if (effects) {
    // Arm the presentation target before calling the adapter so a paused
    // renderer that draws exactly one frame cannot race the waiter.
    await page.evaluate(fx => {
      window.rebuild.applyVisualEffects(fx);
      return window.rebuild.presented();
    }, { ...DEFAULT_VISUAL_EFFECTS, ...effects });
  }
  const png = await page.locator('#host canvas').screenshot();
  const result = await page.evaluate(async base64 => {
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    image.close();
    const { data, width } = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
    let lit = 0;
    let red = 0;
    let light = 0;
    const quadrants = new Set<number>();
    for (let i = 0; i < data.length; i += 4) {
      // Compare to the empty corner, ignoring minor colour conversion noise.
      const delta = Math.abs(data[i] - data[0]) + Math.abs(data[i + 1] - data[1]) + Math.abs(data[i + 2] - data[2]);
      light += delta;
      if (delta < 50) continue;
      const pixel = i / 4;
      quadrants.add(Number(pixel % width >= width / 2) + 2 * Number(pixel / width >= ctx.canvas.height / 2));
      lit++;
      red += data[i];
    }
    return { lit, light, quadrants: quadrants.size, meanRed: red / Math.max(lit, 1) };
  }, png.toString('base64'));
  expect(result.lit).toBeGreaterThan(100);
  expect(result.quadrants).toBe(4);
  return { png, ...result };
}

for (const backend of ['webgl2', 'webgpu'] as const) {
  test('Studio renders a distributed cloud and invalidates paused timing on ' + backend, async ({ page, isMobile }, info) => {
    test.skip(isMobile, 'Fixed 640 × 480 adapter fixture runs on desktop Chromium');
    test.setTimeout(90_000);
    const available = await probeCapabilities(page);
    test.skip(!available[backend], backend + ' unavailable on this origin (NOT_RUN)');
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', msg => {
      if (msg.type() === 'error' || /GL_INVALID_|WebGL: INVALID_|GPUValidationError/i.test(msg.text())) errors.push(msg.text());
    });
    await page.goto('/tests/e2e/fixtures/count-rebuild.html');
    const initial = await page.evaluate(backend => window.rebuild.init({ backend, count: 3000 }), backend);
    try {
      expect(initial.actual).toBe(backend);
      const running = await page.evaluate(async () => {
        window.rebuild.start();
        await window.rebuild.frames(15);
        const status = window.rebuild.status();
        window.rebuild.pause();
        await window.rebuild.presented();
        return status;
      });
      expect(running).toMatchObject({ actual: backend, running: true });
      if (running.gpuTimingAvailable) expect(running.gpuTimeMs).toBeGreaterThan(0);
      else expect(running.gpuTimeMs).toBeNull();
      const solid = await frame(page);
      await info.attach(backend + '-solid.png', { body: solid.png, contentType: 'image/png' });

      // #153 is integrated on dev; age/solid shading must always run and keep positions fixed.
      const before = await page.evaluate(() => window.rebuild.readPositions());
      const age = await frame(page, { colorMode: 'age' });
      await info.attach(backend + '-age.png', { body: age.png, contentType: 'image/png' });
      expect(Math.abs(age.meanRed - solid.meanRed)).toBeGreaterThan(1);
      const restored = await frame(page, { colorMode: 'solid' });
      expect(Math.abs(restored.meanRed - solid.meanRed)).toBeLessThan(1);
      expect((await page.evaluate(() => window.rebuild.readPositions())).absSum).toBe(before.absSum);
      // Opt in on #137 candidates while this PR is draft. A no-op adapter
      // must fail even if the underlying cloud is already bright.
      if (process.env.STUDIO_BLOOM === '1') {
        const bloom = await frame(page, { bloomEnabled: true, bloomStrength: 2, bloomThreshold: 0 });
        await info.attach(backend + '-bloom.png', { body: bloom.png, contentType: 'image/png' });
        expect(bloom.light, 'Bloom must add light to the paused cloud').toBeGreaterThan(solid.light * 1.01);
        const plain = await frame(page, { bloomEnabled: false });
        expect(Math.abs(plain.light - solid.light)).toBeLessThan(solid.light * 0.01);
      } else {
        info.annotations.push({ type: 'NOT_RUN', description: 'Bloom requires #137 and STUDIO_BLOOM=1.' });
      }
      expect(await page.evaluate(() => window.rebuild.status())).toMatchObject({
        actual: backend,
        running: false,
        fps: null,
        fpsAgeMs: null,
        gpuTimingAvailable: false,
        gpuTimeMs: null,
        measurementAgeMs: null,
      });
    } finally {
      await page.evaluate(() => window.rebuild.dispose());
    }
    expect(errors).toEqual([]);
  });
}

test('injected WebGPU loss replaces the paused canvas and resumes real WebGL2 rendering', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Fixed adapter fixture runs on desktop Chromium');
  test.setTimeout(90_000);
  const available = await probeCapabilities(page);
  test.skip(!available.webgpu || !available.webgl2, 'Recovery requires both backends (NOT_RUN)');
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.goto('/tests/e2e/fixtures/count-rebuild.html');
  try {
    const original = await page.evaluateHandle(async () => {
      const init = await window.rebuild.init({ backend: 'webgpu', count: 3000 });
      if (init.actual !== 'webgpu') throw new Error('Expected WebGPU before recovery');
      window.rebuild.start();
      await window.rebuild.frames(5);
      window.rebuild.pause();
      return document.querySelector('#host canvas')!;
    });
    const lost = await page.evaluate(() => {
      window.rebuild.signalWebGpuLoss();
      return window.rebuild.status();
    });
    const paused = { running: false, gpuTimingAvailable: false, gpuTimeMs: null, measurementAgeMs: null };
    expect(lost).toMatchObject({ ...paused, actual: 'unavailable' });
    await expect.poll(() => page.evaluate(() => window.rebuild.status()), { timeout: 30_000 })
      .toMatchObject({ ...paused, actual: 'webgl2' });
    await expect(page.locator('#host canvas')).toHaveCount(1);
    expect(await original.evaluate(canvas => canvas.isConnected)).toBe(false);
    const resumed = await page.evaluate(async () => {
      window.rebuild.start();
      await window.rebuild.frames(5);
      return window.rebuild.status();
    });
    expect(resumed).toMatchObject({ actual: 'webgl2', running: true });
    await frame(page);
  } finally {
    await page.evaluate(() => window.rebuild.dispose());
  }
  expect(errors).toEqual([expect.stringMatching(/WebGPU Device Lost:[\s\S]*Studio test loss/)]);
});
