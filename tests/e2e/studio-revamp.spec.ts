import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Page } from '@playwright/test';
import { configHash } from '../../src/core/measurement/configHash.ts';
import { parsePresetDocument } from '../../src/presets/preset.ts';
import { awaitingStudio } from '../support/studioDependency.ts';

// FakeRenderer exercises the UI, never GPU output. See studio-material.spec.ts.
const test = base.extend({
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
    await use(page);
    expect(errors).toEqual([]);
  },
});

test.describe('Studio UI with a controlled port (#139)', () => {
  test.skip(awaitingStudio, 'BLOCKED on #138 / PR #143 reaching dev');
  test.beforeEach(async ({ page, isMobile }) => {
    await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/tests/e2e/fixtures/renderer-port.html');
    await expect(page.locator('#lab-shell')).toHaveAttribute('data-runtime-phase', 'ready');
  });

  test('Inspector keyboard navigation restores focus and shortcuts respect focused inputs', async ({ page }) => {
    const toggle = page.locator('#studio-inspector-toggle');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press(']');
    await expect(page.locator('#studio-tab-sim')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#studio-tab-visual')).toBeFocused();
    await expect(page.locator('#studio-panel-sim')).toBeHidden();
    await expect(page.locator('#studio-panel-visual')).toBeVisible();
    await page.locator('#camera-distance').focus();
    for (const key of ['f', 'h', ']', 'r', '2', 'Space']) await page.keyboard.press(key);
    await expect(page.locator('#studio-tab-visual')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#studio-theater')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#studio-hud')).toBeVisible();
    expect(await page.evaluate(() => window.uiTest.port.calls.filter(c => ['pause', 'reset'].includes(c.type)))).toEqual([]);
    await expect(page.locator('#mode-attractor')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press('h');
    await expect(page.locator('#studio-hud')).toBeHidden();
    await page.keyboard.press('h');
    await expect(page.locator('#studio-hide-hud')).toBeFocused();
    await page.keyboard.press('f');
    await expect(page.locator('#studio-theater')).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => document.fullscreenElement?.id === 'lab-shell'
      || document.querySelector('#lab-shell')!.hasAttribute('data-theater'))).toBe(true);
    await page.keyboard.press('f');
    await expect(page.locator('#studio-theater')).toHaveAttribute('aria-pressed', 'false');
    expect(await page.evaluate(() => document.fullscreenElement === null)).toBe(true);
  });

  test('gallery selection, visual edits and camera state survive strict export without mutating the source', async ({ page }) => {
    await page.locator('#studio-inspector-toggle').click();
    await page.locator('#studio-tab-presets').click();
    const choose = (name: string) => page.getByRole('button', { name: new RegExp(name) }).click();
    await choose('Solar Vortex');
    const original = await page.evaluate(() => window.uiTest.port.lastConfig);
    expect(original).toMatchObject({ mode: 'vortex' });
    await choose('Deep Abyss');
    expect(await page.evaluate(() => window.uiTest.port.lastConfig?.mode)).toBe('attractor');
    await choose('Solar Vortex');
    await page.locator('#studio-tab-visual').click();
    await page.locator('#opacity').fill('0.42');
    await page.locator('#visual-particle-color').fill('#12abcd');
    await page.locator('#background-color').fill('#112233');
    await page.locator('#additive-blend').uncheck();
    await page.locator('#camera-enabled').uncheck();
    await expect(page.locator('#camera-auto-rotate')).toBeDisabled();
    await page.locator('#camera-enabled').check();
    await page.locator('#camera-auto-rotate').check();
    await page.locator('#camera-distance').fill('80');
    const edited = await page.evaluate(() => window.uiTest.port.lastConfig);
    expect(edited).toMatchObject({
      rendering: { opacity: 0.42, particleColor: '#12abcd', backgroundColor: '#112233', additiveBlend: false },
      camera: { enabled: true, autoRotate: true, distance: 80 },
    });
    await page.locator('#studio-tab-presets').click();
    const pending = page.waitForEvent('download');
    await page.locator('#export-preset').click();
    const download = await pending;
    const exported = parsePresetDocument(await readFile(await download.path(), 'utf8'));
    expect(exported).toMatchObject({ name: 'Solar Vortex', config: edited });
    // Selecting the same count triggers reset(), which clears FakeRenderer.lastConfig.
    const start = await page.evaluate(() => window.uiTest.port.calls.length);
    await choose('Solar Vortex');
    const replay = await page.evaluate(offset => window.uiTest.port.calls.slice(offset)
      .filter(call => call.type !== 'getStatus'), start);
    expect(replay).toEqual([{ type: 'applyConfig', config: original }, { type: 'reset' }]);
  });

  test('GPU chart breaks across unavailable polls and clears on pause and backend replacement', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
    await page.clock.pauseAt(new Date('2026-01-01T00:00:10Z'));
    await page.reload();
    await expect(page.locator('#lab-shell')).toHaveAttribute('data-runtime-phase', 'ready');
    const path = page.locator('#gpu-history');
    const poll = async (available: boolean, ms: number | null) => {
      await page.evaluate(([gpuTimingAvailable, gpuTimeMs]) => window.uiTest.setStatus({
        gpuTimingAvailable, gpuTimeMs, measurementAgeMs: 0,
      }), [available, ms] as const);
      await page.clock.runFor(500);
    };
    await poll(true, 2);
    await poll(false, 2);
    await poll(true, null);
    await expect(page.locator('#gpu-timing')).toHaveText('Không khả dụng');
    await poll(true, 3);
    const segments = (await path.getAttribute('d'))?.match(/[ML]/g);
    expect(segments).toEqual(['M', 'M']);
    await page.locator('#toggle-preview').click();
    await expect(path).not.toHaveAttribute('d');
    await page.locator('#toggle-preview').click();
    await poll(true, 4);
    await expect(path).toHaveAttribute('d', /^M/);
    await page.evaluate(() => window.uiTest.setStatus({ actual: 'webgl2', gpuTimingAvailable: false, gpuTimeMs: null }));
    await page.clock.runFor(500);
    await expect(path).not.toHaveAttribute('d');
  });

  test('shortcut opt-out persists across reloads while direct buttons remain usable', async ({ page }) => {
    await page.locator('#studio-shortcuts').click();
    const dialog = page.locator('#studio-help-dialog');
    await expect(dialog).toBeVisible();
    const optOut = page.locator('#studio-shortcuts-enabled');
    await expect(optOut).toBeChecked();
    await optOut.uncheck();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    await page.reload();
    await expect(page.locator('#lab-shell')).toHaveAttribute('data-runtime-phase', 'ready');
    expect(await page.evaluate(() => localStorage.getItem('particle-lab:studio-shortcuts'))).toBe('off');

    await page.locator('body').focus();
    for (const key of ['h', '2', ']']) await page.keyboard.press(key);
    await expect(page.locator('#studio-hud')).toBeVisible();
    await expect(page.locator('#mode-attractor')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#studio-inspector-toggle')).toHaveAttribute('aria-expanded', 'false');

    await page.locator('#studio-hide-hud').click();
    await expect(page.locator('#studio-hud')).toBeHidden();
    await expect(page.locator('#studio-show-hud')).toBeVisible();
    await page.locator('#studio-show-hud').click();
    await expect(page.locator('#studio-hud')).toBeVisible();
    await page.locator('#mode-vortex').click();
    await expect(page.locator('#mode-vortex')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#studio-inspector-toggle').click();
    await expect(page.locator('#studio-inspector-toggle')).toHaveAttribute('aria-expanded', 'true');

    await page.locator('#studio-shortcuts').click();
    await expect(dialog).toBeVisible();
    await expect(optOut).not.toBeChecked();
  });

  test('visual effects and camera presets leave the live config and preset export unchanged', async ({ page }) => {
    await page.evaluate(() => {
      window.uiTest.port.getVisualCapabilities = () => ({
        bloom: true,
        trails: true,
        colorModes: ['solid', 'velocity', 'age'],
        cameraPresets: ['orbit', 'top', 'side', 'closeup'],
        pngCapture: true,
      });
    });

    await page.locator('#studio-inspector-toggle').click();
    await page.locator('#studio-tab-visual').click();
    await expect(page.locator('#bloomEnabled')).toBeEnabled();

    const exportCurrent = async () => {
      await page.locator('#studio-tab-presets').click();
      const pending = page.waitForEvent('download');
      await page.locator('#export-preset').click();
      const download = await pending;
      return parsePresetDocument(await readFile(await download.path(), 'utf8'));
    };

    const baseline = await exportCurrent();
    const baselineHash = await configHash(baseline.config);
    const baselineRuntime = await page.evaluate(() => ({
      config: window.uiTest.port.lastConfig,
      callCount: window.uiTest.port.calls.length,
    }));
    if (!baselineRuntime.config) throw new Error('Expected a live renderer config before changing the view');
    const baselineRuntimeHash = await configHash(baselineRuntime.config);

    await page.locator('#studio-tab-visual').click();
    await page.locator('#bloomEnabled').check();
    await page.locator('#trailsEnabled').check();
    await page.locator('#studio-color-mode').selectOption('age');
    await page.locator('#studio-camera-preset').selectOption('closeup');

    const { config: runtimeConfig, calls } = await page.evaluate(callCount => ({
      config: window.uiTest.port.lastConfig,
      calls: window.uiTest.port.calls.slice(callCount),
    }), baselineRuntime.callCount);
    expect(calls.filter(call => call.type === 'applyConfig')).toEqual([]);
    expect(calls).toContainEqual({
      type: 'applyVisualEffects',
      fx: expect.objectContaining({ bloomEnabled: true, trailsEnabled: true, colorMode: 'age' }),
    });
    expect(calls).toContainEqual({ type: 'setCameraPreset', preset: 'closeup' });
    if (!runtimeConfig) throw new Error('Expected the live renderer config to survive view changes');
    expect(runtimeConfig).toEqual(baselineRuntime.config);
    expect(await configHash(runtimeConfig)).toBe(baselineRuntimeHash);

    const after = await exportCurrent();
    expect(after.config).toEqual(baseline.config);
    expect(await configHash(after.config)).toBe(baselineHash);
  });

  test('reduced-motion layout and accessible Inspector tabs @a11y', async ({ page, isMobile }) => {
    await page.locator('#studio-inspector-toggle').click();
    for (const tab of ['sim', 'visual', 'presets']) {
      await page.locator('#studio-tab-' + tab).click();
      await expect(page.locator('#studio-panel-' + tab)).toBeVisible();
      await checkLayout(page, isMobile ? 390 : 1440);
      const audit = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      expect(audit.violations, tab).toEqual([]);
    }
  });
});

async function checkLayout(page: Page, width: number) {
  const layout = await page.evaluate(() => {
    const drawer = document.querySelector<HTMLElement>('#studio-inspector')!;
    const bounds = drawer.getBoundingClientRect();
    return {
      width: window.innerWidth,
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
        || drawer.scrollWidth > drawer.clientWidth
        || bounds.left < 0 || bounds.right > innerWidth,
      reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
      scrolling: getComputedStyle(document.documentElement).scrollBehavior,
      animations: document.getAnimations().filter(a => a.playState === 'running').map(a => a.id),
    };
  });
  expect(layout).toEqual({ width, overflow: false, reduced: true, scrolling: 'auto', animations: [] });
}
