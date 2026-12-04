import { writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { fitSoftwareRuntimeViewport, openStudioTab } from '../support/studioNavigation.ts';

declare global {
  interface Window { pausedSceneDraws: number }
}

test('paused WebGL2 submits frames for changes and stays idle between them @evidence', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await fitSoftwareRuntimeViewport(page, false);
  await page.addInitScript(() => {
    window.pausedSceneDraws = 0;
    const proto = WebGL2RenderingContext.prototype;
    for (const key of ['drawArrays', 'drawArraysInstanced', 'drawElements', 'drawElementsInstanced'] as const) {
      const draw = proto[key];
      Object.defineProperty(proto, key, {
        configurable: true, writable: true,
        value(this: WebGL2RenderingContext, ...args: number[]) {
          if (this.canvas instanceof HTMLCanvasElement && this.canvas.id === 'preview-canvas'
              && !this.isEnabled(this.RASTERIZER_DISCARD)) window.pausedSceneDraws += 1;
          Reflect.apply(draw, this, args);
        },
      });
    }
  });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/?webgl=1');
  const supported = await page.evaluate(() => document.createElement('canvas').getContext('webgl2') !== null);
  test.skip(!supported, 'WebGL2 is unavailable in this browser');
  await expect(page.locator('#actual-backend')).toHaveText('WebGL2', { timeout: 60_000 });
  const toggle = page.locator('#toggle-preview');
  const inspector = page.locator('#studio-inspector-toggle');
  const canvas = page.locator('#preview-canvas');
  await openStudioTab(page, 'sim');
  await page.locator('#particle-count').fill('1000');
  await page.locator('#particle-count').press('Tab');
  await inspector.click();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-label', 'Tiếp tục xem trước');
  const draws = () => page.evaluate(() => window.pausedSceneDraws);
  const frames = (count: number) => page.evaluate(async n => {
    for (let frame = 0; frame < n; frame += 1) await new Promise(requestAnimationFrame);
  }, count);
  const assertIdle = async () => {
    await frames(4);
    const before = await draws();
    await frames(8);
    expect(await draws()).toBe(before);
  };
  await assertIdle();

  const bounds = await canvas.boundingBox();
  if (!bounds) throw new Error('Expected a visible WebGL2 canvas.');
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  const beforeOrbit = await draws();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 65, y - 30, { steps: 5 });
  await page.mouse.up();
  await expect.poll(draws).toBeGreaterThan(beforeOrbit);
  await assertIdle();
  const beforeZoom = await draws();
  await page.mouse.wheel(0, 120);
  await expect.poll(draws).toBeGreaterThan(beforeZoom);
  await assertIdle();

  await openStudioTab(page, 'visual');
  const beforeAppearance = await draws();
  await page.locator('#opacity').fill('0.8');
  await expect.poll(draws).toBeGreaterThan(beforeAppearance);
  await assertIdle();
  const autoRotate = page.locator('#camera-auto-rotate');
  await autoRotate.check();
  await frames(4);
  const beforeRotation = await draws();
  await frames(8);
  expect(await draws()).toBeGreaterThan(beforeRotation);
  await autoRotate.uncheck();
  await assertIdle();

  const beforeReset = await draws();
  await page.locator('#reset-preview').click();
  await expect.poll(draws).toBeGreaterThan(beforeReset);
  await assertIdle();
  const beforeResize = await draws();
  await page.setViewportSize({ width: 900, height: 650 });
  await expect.poll(draws).toBeGreaterThan(beforeResize);
  await assertIdle();

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-label', 'Tạm dừng xem trước');
  const resumed = await draws();
  await frames(8);
  expect(await draws()).toBeGreaterThan(resumed);
  const device = await canvas.evaluate((node: HTMLCanvasElement) => {
    const gl = node.getContext('webgl2')!;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return { width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, dpr: devicePixelRatio,
      renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null };
  });
  const evidence = testInfo.outputPath('paused-render-device.json');
  await writeFile(evidence, JSON.stringify(device, null, 2));
  await testInfo.attach('paused-render-device.json', { path: evidence, contentType: 'application/json' });
  expect(errors).toEqual([]);
});
