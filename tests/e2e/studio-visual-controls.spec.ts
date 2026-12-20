import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { CAMERA_PRESETS, DEFAULT_VISUAL_EFFECTS, VISUAL_EFFECT_RANGES } from '../../src/core/types/visual.ts';
import { openStudioTab } from '../support/studioNavigation.ts';
import type {} from './fixtures/visual-capture.ts';

const fixture = '/tests/e2e/fixtures/renderer-port.html';
const captureButton = (page: Page) => page.getByRole('button', { name: 'Xuất PNG' });
const cameraControl = (page: Page) => page.getByRole('combobox', { name: 'Góc máy đặt sẵn' });

async function configurePort(page: Page) {
  await page.evaluate(async () => {
    const fixtureModule = '/tests/e2e/fixtures/visual-capture.ts';
    const { controlCapture } = await import(fixtureModule) as typeof import('./fixtures/visual-capture.ts');
    window.visualCaptureTest = controlCapture();
    const port = window.uiTest.port;
    port.getVisualCapabilities = () => ({
      bloom: true, trails: true, colorModes: ['solid', 'velocity', 'age'],
      cameraPresets: ['orbit', 'top', 'side', 'closeup'], pngCapture: true,
    });
  });
}

test.beforeEach(async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(fixture);
  await openStudioTab(page, 'visual');
});

test('visual controls follow capabilities and keep desired state across fallback, recovery and reset', async ({ page }) => {
  const bloom = page.getByRole('checkbox', { name: 'Bật Bloom' });
  const trails = page.getByRole('checkbox', { name: 'Bật vệt chuyển động' });
  const color = page.getByLabel('Chế độ màu');
  const camera = cameraControl(page);
  await expect(bloom).toBeDisabled();
  await expect(camera).toBeDisabled();
  await expect(captureButton(page)).toBeDisabled();
  await configurePort(page);
  await expect(bloom).toBeEnabled();
  await bloom.check();
  await trails.check();
  for (const [name, range] of Object.entries(VISUAL_EFFECT_RANGES)) {
    const field = page.locator(`[name="${name}"]`);
    await expect(field).toHaveAttribute('min', String(range.min));
    await expect(field).toHaveAttribute('max', String(range.max));
    await expect(field).toHaveAttribute('step', String(range.step));
    await field.fill(String(range.max + 1));
    await field.press('Tab');
    await expect(field).toHaveValue(String(DEFAULT_VISUAL_EFFECTS[name as keyof typeof VISUAL_EFFECT_RANGES]));
    await field.fill(String(range.max));
    await field.press('Tab');
  }
  await color.selectOption('age');
  for (const choice of [...CAMERA_PRESETS.slice(1), CAMERA_PRESETS[0], 'closeup']) {
    await camera.selectOption(choice);
  }
  await page.locator('#reset-preview').click();
  await expect(bloom).toBeChecked();
  await expect(camera).toHaveValue('closeup');

  await page.evaluate(() => {
    const { port } = window.uiTest;
    const full = port.getVisualCapabilities!;
    port.getVisualCapabilities = () => port.getStatus().actual === 'webgl2'
      ? { bloom: false, trails: false, colorModes: ['solid'], cameraPresets: ['orbit'], pngCapture: false }
      : full();
    window.uiTest.setStatus({ actual: 'webgl2' });
  });
  await expect(bloom).toBeDisabled();
  await expect(bloom).toBeChecked();
  await expect(page.locator('#studio-visual-state')).toContainText('Backend chưa hỗ trợ');
  await expect(camera.locator('option[value="closeup"]')).toBeDisabled();
  await expect(captureButton(page)).toBeDisabled();
  await page.evaluate(() => window.uiTest.setStatus({ actual: 'webgpu' }));
  await expect(bloom).toBeEnabled();
  await expect(color).toHaveValue('age');
  await expect(camera).toHaveValue('closeup');
  const calls = await page.evaluate(() => window.uiTest.port.calls);
  expect(calls).toContainEqual({ type: 'applyVisualEffects', fx: {
    bloomEnabled: true, trailsEnabled: true, colorMode: 'age',
    ...Object.fromEntries(Object.entries(VISUAL_EFFECT_RANGES).map(([name, range]) => [name, range.max])),
  } });
  for (const preset of CAMERA_PRESETS) expect(calls).toContainEqual({ type: 'setCameraPreset', preset });

  await openStudioTab(page, 'presets');
  await page.locator('#restore-defaults').click();
  await openStudioTab(page, 'visual');
  await expect(bloom).not.toBeChecked();
  await expect(trails).not.toBeChecked();
  await expect(color).toHaveValue('solid');
  await expect(camera).toHaveValue('orbit');
});

test('paused PNG downloads valid bytes, revokes its URL and clears pending across errors', async ({ page }) => {
  await configurePort(page);
  const capture = captureButton(page);
  await page.locator('#toggle-preview').click();
  const simulationCommands = () => page.evaluate(() => window.uiTest.port.calls
    .filter(call => ['start', 'pause', 'reset', 'applyConfig'].includes(call.type)));
  const beforeCapture = await simulationCommands();
  await page.evaluate(() => {
    const revoke = URL.revokeObjectURL;
    URL.revokeObjectURL = url => {
      if (url.startsWith('blob:')) document.body.dataset.pngRevoked = 'true';
      revoke(url);
    };
  });
  await capture.focus();
  await page.keyboard.press('Enter');
  await expect(capture).toHaveAttribute('aria-busy', 'true');
  await expect(capture).toBeDisabled();
  await expect(capture).toBeFocused();
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => window.visualCaptureTest!.requests())).toBe(1);
  const download = page.waitForEvent('download');
  await page.evaluate(() => window.visualCaptureTest!.finish());
  const file = await download;
  await expect(capture).toBeEnabled();
  await expect(capture).toBeFocused();
  expect(file.suggestedFilename()).toBe('particle-studio.png');
  const bytes = await readFile(await file.path());
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(bytes.readUInt32BE(16)).toBe(1);
  expect(bytes.readUInt32BE(20)).toBe(1);
  await expect(page.locator('body')).toHaveAttribute('data-png-revoked', 'true');
  await expect(page.locator('#toggle-preview')).toHaveAttribute('aria-label', 'Tiếp tục xem trước');
  for (const [reason, message] of [
    ['cancelled', 'Đã hủy yêu cầu PNG.'], ['unsupported', 'Backend hiện tại chưa hỗ trợ xuất PNG.'],
    ['unavailable', 'Chưa có khung hình để xuất PNG.'], ['invalid-image', 'Không thể xuất PNG.'],
  ] as const) {
    await capture.click();
    await page.evaluate(reason => window.visualCaptureTest!.finish(reason), reason);
    await expect(page.locator('#toast')).toHaveText(message);
    await expect(capture).toBeEnabled();
  }
  expect(await simulationCommands()).toEqual(beforeCapture);
});

test('same-name replacement refreshes availability and invalidates pending PNGs, including on disposal', async ({ page }) => {
  await configurePort(page);
  const capture = captureButton(page);
  await page.evaluate(() => {
    HTMLAnchorElement.prototype.click = () => { document.body.dataset.lateDownload = 'true'; };
  });
  await capture.click();
  await page.evaluate(() => {
    const canvas = document.querySelector('#preview-canvas')!;
    canvas.replaceWith(canvas.cloneNode());
    window.visualCaptureTest!.finish();
  });
  await expect(capture).toBeEnabled();
  expect(await page.locator('body').getAttribute('data-late-download')).toBeNull();
  await page.evaluate(() => {
    const port = window.uiTest.port;
    const original = port.getVisualCapabilities!;
    port.getVisualCapabilities = () => ({ ...original(), pngCapture: false, bloom: false });
  });
  await expect(capture).toBeDisabled();
  await expect(page.getByRole('checkbox', { name: 'Bật Bloom' })).toBeDisabled();
  await configurePort(page);
  await capture.click();
  await page.evaluate(() => {
    window.uiTest.unmount();
    window.visualCaptureTest!.finish();
  });
  await expect(capture).toBeDisabled();
  await expect(capture).not.toHaveAttribute('aria-busy', 'true');
  expect(await page.locator('body').getAttribute('data-late-download')).toBeNull();
});

test('visual controls fit at desktop/mobile sizes with keyboard and no axe AA violations @a11y', async ({ page, isMobile }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await configurePort(page);
  await expect(page.getByRole('checkbox', { name: 'Bật Bloom' })).toBeEnabled();
  await page.locator('#camera-distance').focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('checkbox', { name: 'Bật Bloom' })).toBeFocused();
  const layout = await page.evaluate(() => ({
    fits: document.documentElement.scrollWidth <= innerWidth,
    focusVisible: document.activeElement?.matches(':focus-visible'),
  }));
  expect(layout).toEqual({ fits: true, focusVisible: true });
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(violations).toEqual([]);

  if (isMobile) {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.evaluate(() => window.uiTest.setStatus({ actual: 'webgl2', requested: 'webgpu' }));
    await expect(page.locator('#actual-backend')).toHaveText('WebGL2 fallback');
    const compact = await page.evaluate(() => ({
      headerHeight: document.querySelector('.studio-header')!.getBoundingClientRect().height,
      buttonsFit: [...document.querySelectorAll('.studio-actions button')].every(button => {
        const rect = button.getBoundingClientRect();
        return rect.width >= 44 && rect.height >= 44 && rect.left >= 0 && rect.right <= innerWidth;
      }),
    }));
    expect(compact.buttonsFit).toBe(true);
    expect(compact.headerHeight).toBeLessThan(100);
  }
});
