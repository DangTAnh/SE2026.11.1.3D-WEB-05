import { fitSoftwareRuntimeViewport, openStudioTab } from '../support/studioNavigation.ts';
import { expect, test } from '@playwright/test';

const fixturePage = '/tests/e2e/fixtures/renderer-port.html';

test('production WebGL2 shows live FPS and clears metrics when paused', async ({ page, isMobile }, testInfo) => {
  // Initialize the real 65536 default before reducing the status workload.
  // Match production smoke budget so slow software GL leaves time to pause.
  test.setTimeout(90_000);
  await fitSoftwareRuntimeViewport(page, isMobile);
  await page.goto('/?webgl=1');
  // Probe in-page without transferring an ElementHandle over the connection.
  const supported = await page.evaluate(() =>
    document.querySelector<HTMLCanvasElement>('#preview-canvas')!.getContext('webgl2') !== null);
  test.skip(!supported, 'This browser cannot initialize WebGL2 on the application canvas.');
  await expect(page.locator('#actual-backend')).toHaveText('WebGL2', { timeout: 60_000 });
  await expect(page.locator('#runtime-phase-label')).toHaveText('READY');
  // Exercise status transitions on a small real GPU workload. The v2 default
  // (65536) is validated by the production initialization smoke; software
  // rendering it here makes screenshot/click latency dominate this status test.
  await openStudioTab(page, 'sim');
  await page.locator('#particle-count').fill('1000');
  await page.locator('#studio-inspector-toggle').click();
  await expect(page.locator('#runtime-fps')).toHaveText(/^(?:<1|[1-9]\d*) FPS$/, { timeout: 20_000 });
  await expect(page.locator('#runtime-fps-detail')).toHaveText('Dữ liệu từ renderer');
  await page.screenshot({ path: testInfo.outputPath('live-webgl2.png') });
  await page.locator('#toggle-preview').click();
  await expect(page.locator('#runtime-fps')).toHaveText('—');
  await expect(page.locator('#gpu-timing')).toHaveText('Không khả dụng');
  await expect(page.locator('#gpu-timing-detail')).toContainText('tạm dừng');
  await page.locator('#toggle-preview').click();
  await expect(page.locator('#runtime-fps')).toHaveText(/^(?:<1|[1-9]\d*) FPS$/, { timeout: 20_000 });
});

test('pending init shows loading without fabricated metrics, then displays the initialized port', async ({ page }) => {
  await page.addInitScript(() => { window.deferRendererInit = true; });
  await page.goto(fixturePage);
  await expect(page.locator('#runtime-phase-label')).toHaveText('INITIALIZING');
  await expect(page.locator('#actual-backend')).toHaveText('Đang khởi tạo');
  await expect(page.locator('#runtime-fps')).toHaveText('—');
  await expect(page.locator('#gpu-timing')).toHaveText('Không khả dụng');
  await expect(page.locator('[data-runtime-control]:not(:disabled)')).toHaveCount(0);
  await page.evaluate(() => window.finishRendererInit?.());
  await expect(page.locator('#actual-backend')).toHaveText('WebGPU');
  await expect(page.locator('#runtime-phase-label')).toHaveText('READY');
  await expect(page.locator('#mode-vortex')).toBeEnabled();
});

test('live status replaces metrics and backend identity across failure and recovery', async ({ page }) => {
  await page.clock.install();
  await page.goto(fixturePage);
  await expect(page.locator('#actual-backend')).toHaveText('WebGPU');
  await page.evaluate(() => window.uiTest.setStatus({ fps: 61.7, fpsAgeMs: 0, gpuTimingAvailable: true, measurementAgeMs: 0, gpuTimeMs: 1.25 }));
  await page.clock.fastForward(500);
  await expect(page.locator('#runtime-fps')).toHaveText('62 FPS');
  await expect(page.locator('#gpu-timing')).toHaveText('1.25 ms');

  await page.evaluate(() => window.uiTest.setStatus({ fpsAgeMs: 2001 }));
  await page.clock.fastForward(500);
  await expect(page.locator('#runtime-fps')).toHaveText('—');
  await expect(page.locator('#runtime-fps-detail')).toHaveText('Số đo FPS đã cũ');
  await expect(page.locator('#gpu-timing')).toHaveText('1.25 ms');

  await page.evaluate(() => window.uiTest.setStatus({ measurementAgeMs: 2_001 }));
  await page.clock.fastForward(500);
  await expect(page.locator('#gpu-timing')).toHaveText('Không khả dụng');

  await page.evaluate(() => window.uiTest.setStatus({ gpuTimingAvailable: true, measurementAgeMs: 0, gpuTimeMs: 0 }));
  await page.clock.fastForward(500);
  await expect(page.locator('#gpu-timing')).toHaveText('Không khả dụng');

  await page.evaluate(() => window.uiTest.setStatus({ actual: 'webgl2', requested: 'webgpu', fps: 48, fpsAgeMs: 0,
    gpuTimingAvailable: false, measurementAgeMs: null, gpuTimeMs: 0 }));
  await page.clock.fastForward(500);
  await expect(page.locator('#actual-backend')).toHaveText('WebGL2 fallback');
  await expect(page.locator('#runtime-fps')).toHaveText('48 FPS');
  await expect(page.locator('#gpu-timing')).toHaveText('Không khả dụng');

  await page.evaluate(() => window.uiTest.setStatus({ actual: 'unavailable' }));
  await page.clock.fastForward(500);
  await expect(page.locator('#actual-backend')).toHaveText('Không khả dụng');
  await expect(page.locator('#runtime-fps')).toHaveText('—');
  await expect(page.locator('#mode-vortex')).toBeDisabled();
  await expect(page.locator('#export-preset')).toBeEnabled();
  await expect(page.locator('#import-preset')).toBeEnabled();

  await page.evaluate(() => window.uiTest.setFailure(true));
  await page.clock.fastForward(500);
  await expect(page.locator('#lab-shell')).toHaveAttribute('data-runtime-phase', 'error');
  await expect(page.locator('#runtime-notice')).not.toContainText('internal');

  await page.evaluate(() => {
    window.uiTest.setFailure(false);
    window.uiTest.setStatus({ actual: 'webgpu', fps: 60, fpsAgeMs: 0, gpuTimingAvailable: true, measurementAgeMs: 0, gpuTimeMs: 2 });
  });
  await page.clock.fastForward(500);
  await expect(page.locator('#runtime-phase-label')).toHaveText('READY');
  await expect(page.locator('#runtime-notice')).toBeHidden();
  await expect(page.locator('#actual-backend')).toHaveText('WebGPU');
  await expect(page.locator('#mode-vortex')).toBeEnabled();
  await expect(page.locator('#gpu-timing')).toHaveText('2.00 ms');
});

test('paused and invalid samples never keep old GPU timing visible', async ({ page }) => {
  await page.clock.install();
  await page.goto(fixturePage);
  await page.evaluate(() => window.uiTest.setStatus({ fps: 60, fpsAgeMs: 0, gpuTimingAvailable: true, measurementAgeMs: 0, gpuTimeMs: 3 }));
  await page.clock.fastForward(500);
  await expect(page.locator('#gpu-timing')).toHaveText('3.00 ms');
  await page.evaluate(() => window.uiTest.setStatus({ running: false }));
  await page.clock.fastForward(500);
  await expect(page.locator('#runtime-fps')).toHaveText('—');
  await expect(page.locator('#gpu-timing')).toHaveText('Không khả dụng');
  await expect(page.locator('#gpu-timing-detail')).toContainText('tạm dừng');
  await page.locator('#toggle-preview').click();
  await expect(page.locator('#toggle-preview')).toHaveAttribute('aria-label', 'Tạm dừng xem trước');
  expect(await page.evaluate(() => window.uiTest.port.getStatus().running)).toBe(true);
  await page.evaluate(() => window.uiTest.setStatus({ running: true, fps: NaN, measurementAgeMs: 0, gpuTimeMs: -1 }));
  await page.clock.fastForward(500);
  await expect(page.locator('#runtime-fps')).toHaveText('—');
  await expect(page.locator('#runtime-fps-detail')).toHaveText('Không có số đo hợp lệ');
  await expect(page.locator('#gpu-timing')).toHaveText('Không khả dụng');
});
test('status history respects gaps, lifecycle resets and invalid GPU values', async ({ page }) => {
  // Freeze time before the page installs its polling interval so a live poll
  // cannot repopulate the history between a reset click and the assertion.
  const start = new Date('2026-01-01T00:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 60_000));
  await page.goto(fixturePage);
  const fps = page.locator('#fps-history');
  const gpu = page.locator('#gpu-history');
  await page.evaluate(() => window.uiTest.setStatus({
    actual: 'webgpu', running: true, fps: 60, fpsAgeMs: 0, gpuTimingAvailable: true, gpuTimeMs: 1, measurementAgeMs: 10,
  }));
  await page.clock.runFor(1000);
  await expect(fps).toHaveAttribute('d', /M.+L/);
  await page.evaluate(() => window.uiTest.setStatus({gpuTimingAvailable: false, gpuTimeMs: null}));
  await page.clock.runFor(500);
  await page.evaluate(() => window.uiTest.setStatus({gpuTimingAvailable: true, gpuTimeMs: 1.01}));
  await page.clock.runFor(500);
  await expect(gpu).toHaveAttribute('d', /M.+M/);
  await page.locator('#toggle-preview').click();
  expect(await gpu.getAttribute('d')).toBeNull();
  await page.locator('#toggle-preview').click();
  await page.clock.runFor(1000);
  await page.locator('#reset-preview').click();
  expect(await fps.getAttribute('d')).toBeNull();
  await page.clock.runFor(1000);
  await page.evaluate(() => {
    const canvas = document.querySelector('#preview-canvas')!;
    canvas.replaceWith(canvas.cloneNode());
  });
  await page.clock.runFor(500);
  expect(await fps.getAttribute('d')).not.toMatch(/L/);
  await page.evaluate(() => window.uiTest.setStatus({ actual: 'unavailable', gpuTimeMs: Infinity }));
  await page.clock.runFor(500);
  expect(await fps.getAttribute('d')).toBeNull();
  expect(await gpu.getAttribute('d')).toBeNull();
});

test('status chart has 60 slots and bounded scale for small, constant and extreme values', async ({ page }) => {
  await page.goto(fixturePage);
  const paths = await page.evaluate(async () => {
    const url = '/src/ui/overlays/sparkline.ts';
    const { createSparkline } = await import(url);
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    const chart = createSparkline(path, 5);
    const read = () => path.getAttribute('d');
    for (let i = 0; i < 65; i++) chart.sample(60);
    const constant = read();
    chart.sample(60.01);
    const small = read();
    chart.clear();
    for (const value of [1, null, NaN, Infinity, -1, Number.MAX_VALUE, Number.MAX_VALUE]) chart.sample(value);
    const extreme = read();
    return { constant, small, extreme };
  });
  expect(paths.constant?.match(/[ML]/g)).toHaveLength(60);
  expect(paths.constant).toMatch(/^M0\.00 11\.00.*L96\.00 11\.00$/);
  expect(paths.small).toMatch(/L96\.00 10\.98$/);
  expect(paths.extreme).toMatch(/M.+M.+L/);
  expect(paths.extreme).not.toMatch(/NaN|Infinity/);
});

test('FPS disappears when frames stop even though running intent and fresh GPU timing persist', async ({ page }, testInfo) => {
  await page.clock.install();
  await page.goto(fixturePage);
  await page.evaluate(() => {
    const { port } = window.uiTest;
    const readStatus = port.getStatus.bind(port);
    const sampledAt = performance.now();
    port.getStatus = () => ({
      ...readStatus(), fps: 60, fpsAgeMs: performance.now() - sampledAt,
      gpuTimingAvailable: true, measurementAgeMs: 0, gpuTimeMs: 2,
    });
  });
  await page.clock.fastForward(500);
  await expect(page.locator('#runtime-fps')).toHaveText('60 FPS');
  await page.screenshot({ path: testInfo.outputPath('fps-fresh.png') });
  await page.clock.fastForward(2001);
  await expect(page.locator('#runtime-fps')).toHaveText('—');
  await expect(page.locator('#runtime-fps-detail')).toHaveText('Số đo FPS đã cũ');
  await expect(page.locator('#gpu-timing')).toHaveText('2.00 ms');
  await expect(page.locator('#actual-backend')).toHaveText('WebGPU');
  await page.screenshot({ path: testInfo.outputPath('fps-stale.png') });
});

test('Studio text and sparkline share the same freshness and validity rules', async ({ page }) => {
  const start = new Date('2026-01-01T00:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 60_000));
  await page.goto(fixturePage);
  const fpsText = page.locator('#runtime-fps');
  const fpsPath = page.locator('#fps-history');
  const gpuPath = page.locator('#gpu-history');
  const update = async (fps: number, fpsAgeMs: number) => {
    await page.evaluate(({ fps, fpsAgeMs }) => window.uiTest.setStatus({
      fps, fpsAgeMs, gpuTimingAvailable: true, measurementAgeMs: 0, gpuTimeMs: 2,
    }), { fps, fpsAgeMs });
    await page.clock.runFor(500);
  };

  await update(60, 0);
  await expect(fpsText).toHaveText('60 FPS');
  await update(59, 2000);
  await expect(fpsText).toHaveText('59 FPS');
  await expect(fpsPath).toHaveAttribute('d', /^M[^ML]+L[^ML]+$/);
  await update(59, 2001);
  await expect(fpsText).toHaveText('—');
  await expect(page.locator('#runtime-fps-detail')).toHaveText('Số đo FPS đã cũ');
  await update(0, 0);
  await expect(fpsText).toHaveText('—');
  await expect(page.locator('#runtime-fps-detail')).toHaveText('Không có số đo hợp lệ');
  await update(NaN, 0);
  await expect(fpsText).toHaveText('—');
  await expect(page.locator('#runtime-fps-detail')).toHaveText('Không có số đo hợp lệ');
  await update(0.4, 0);
  await expect(fpsText).toHaveText('<1 FPS');
  await expect(fpsPath).toHaveAttribute('d', /^M[^ML]+L[^ML]+M[^ML]+$/);
  await expect(page.locator('#gpu-timing')).toHaveText('2.00 ms');
  await expect(gpuPath).toHaveAttribute('d', /^M[^ML]+(?:L[^ML]+){5}$/);
});
