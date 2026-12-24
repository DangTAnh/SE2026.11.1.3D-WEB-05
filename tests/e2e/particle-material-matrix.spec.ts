/**
 * #169 — shared TSL particle material matrix on actual WebGPU and forced WebGL2.
 *
 * Two evidence layers:
 * 1. `particle-material-matrix.html` renders a deterministic scene with the real
 *    `createParticleMaterial` + shared buffers and the real bloom pipeline
 *    (`createPostProcessing`). 3 particles: left (mid-life, still), centre
 *    (mid-life, saturated velocity) and right (age 0.92, still) over the product
 *    background. The matrix covers solid/velocity/age x normal/additive blend x
 *    bloom off/on, plus a lifetime-fade strip and a blend-overlap pair.
 * 2. A production Studio smoke: pauses the real app, switches colour modes,
 *    bloom and additive blend through the normal UI, captures frames through the
 *    product PNG path and checks the frames on the actual backend.
 *
 * A missing backend produces a recorded SKIP/NOT_RUN, never a pass. The `@evidence`
 * test writes capture-only PNGs and JSON to the Playwright result directory; it is
 * excluded from `npm run test:e2e` and run explicitly with `--headed` on a host
 * with physical GPU access.
 */
import { execSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { InitResult, MatrixBackend, MatrixCellOptions, SceneMetrics } from './fixtures/particle-material-matrix.ts';
import { probeCapabilities } from './support/capabilities.ts';
import { openStudioTab } from '../support/studioNavigation.ts';

const FIXTURE = '/tests/e2e/fixtures/particle-material-matrix.html';
const MODES = ['solid', 'velocity', 'age'] as const;
const BACKENDS: readonly MatrixBackend[] = ['webgl2', 'webgpu'];
const STUDIO_BACKGROUND: readonly [number, number, number] = [7, 17, 31];
const LIT_THRESHOLD = 30;
const REVISION = execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim();

function collectProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('pageerror', error => problems.push(`pageerror: ${error.message}`));
  page.on('console', message => {
    const text = message.text();
    if (message.type() === 'error' || /GL_INVALID_|WebGL: INVALID_|GPUValidationError|Post-processing is unavailable/i.test(text)) {
      problems.push(`${message.type()}: ${text}`);
    }
  });
  return problems;
}

function region(cell: SceneMetrics, label: string): SceneMetrics['regions'][number]['metrics'] {
  const found = cell.regions.find(entry => entry.label === label);
  if (!found) throw new Error(`Missing region ${label}`);
  return found.metrics;
}

function redExcess(regionMetrics: SceneMetrics['regions'][number]['metrics']): number {
  return regionMetrics.mean[0] - Math.max(regionMetrics.mean[1], regionMetrics.mean[2]);
}

function cyanExcess(regionMetrics: SceneMetrics['regions'][number]['metrics']): number {
  return Math.min(regionMetrics.mean[1], regionMetrics.mean[2]) - regionMetrics.mean[0];
}

function stripPng(cell: SceneMetrics): Omit<SceneMetrics, 'png'> {
  const { png: _png, ...rest } = cell;
  return rest;
}

function suffix(additiveBlend: boolean): string {
  return additiveBlend ? 'additive' : 'normal';
}

async function startMatrix(page: Page, backend: MatrixBackend): Promise<{ available: boolean; init?: InitResult }> {
  const available = (await probeCapabilities(page))[backend];
  if (!available) return { available: false };
  await page.goto(FIXTURE);
  await page.waitForFunction(() => Boolean(window.matrix));
  const init = await page.evaluate((requested) => window.matrix.init(requested), backend);
  return { available: true, init };
}

interface FrameMeasure {
  width: number;
  height: number;
  lit: number;
  light: number;
  mean: [number, number, number];
  maxDelta: number;
  localContrastPixels: number;
}

async function measurePng(page: Page, png: Buffer): Promise<FrameMeasure> {
  return page.evaluate(async ([base64, background, threshold]) => {
    const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d')!;
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    const [bgR, bgG, bgB] = background;
    let lit = 0;
    let light = 0;
    let maxDelta = 0;
    let localContrastPixels = 0;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    for (let i = 0; i < data.length; i += 4) {
      const delta = Math.abs(data[i]! - bgR) + Math.abs(data[i + 1]! - bgG) + Math.abs(data[i + 2]! - bgB);
      light += delta;
      if (delta > maxDelta) maxDelta = delta;
      // Compare nearby pixels without crossing a row or counting flat glare.
      if ((i / 4) % bitmap.width < bitmap.width - 4) {
        const difference = Math.abs(data[i]! - data[i + 16]!)
          + Math.abs(data[i + 1]! - data[i + 17]!) + Math.abs(data[i + 2]! - data[i + 18]!);
        if (difference >= threshold) localContrastPixels++;
      }
      if (delta >= threshold) {
        lit += 1;
        sumR += data[i]!;
        sumG += data[i + 1]!;
        sumB += data[i + 2]!;
      }
    }
    const measured = {
      width: bitmap.width,
      height: bitmap.height,
      lit,
      light,
      mean: (lit === 0 ? [0, 0, 0] : [sumR / lit, sumG / lit, sumB / lit]) as [number, number, number],
      maxDelta,
      localContrastPixels,
    };
    bitmap.close();
    return measured;
  }, [png.toString('base64'), STUDIO_BACKGROUND as unknown as [number, number, number], LIT_THRESHOLD] as const);
}

async function changedPixels(page: Page, first: Buffer, second: Buffer): Promise<number> {
  return page.evaluate(async ([a, b]) => {
    const decode = async (base64: string) => {
      const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, image.width, image.height).data;
      image.close();
      return pixels;
    };
    const [x, y] = await Promise.all([decode(a), decode(b)]);
    let changed = 0;
    for (let i = 0; i < x.length; i += 4) {
      if (Math.abs(x[i]! - y[i]!) + Math.abs(x[i + 1]! - y[i + 1]!) + Math.abs(x[i + 2]! - y[i + 2]!) >= 30) changed += 1;
    }
    return changed;
  }, [first.toString('base64'), second.toString('base64')] as const);
}

async function captureStudioPng(page: Page): Promise<Buffer> {
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#studio-png').click();
  const download = await downloadPromise;
  return readFile(await download.path());
}

function dataUrlBytes(dataUrl: string): Buffer {
  const comma = dataUrl.indexOf(',');
  if (comma < 0 || !dataUrl.startsWith('data:image/png;base64,')) throw new Error('Expected a PNG data URL.');
  return Buffer.from(dataUrl.slice(comma + 1), 'base64');
}

interface EnvironmentInfo {
  userAgent: string;
  webglRenderer: string | null;
  webgpuAdapter: Record<string, string> | null;
}

async function readEnvironment(page: Page): Promise<EnvironmentInfo> {
  await page.goto('/tests/e2e/fixtures/capability-probe.html');
  return page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    let webglRenderer: string | null = null;
    if (gl) {
      const extension = gl.getExtension('WEBGL_debug_renderer_info');
      webglRenderer = extension
        ? String(gl.getParameter(extension.UNMASKED_RENDERER_WEBGL))
        : String(gl.getParameter(gl.RENDERER));
    }
    const gpu = (navigator as Navigator & {
      gpu?: { requestAdapter(): Promise<null | { info?: Record<string, unknown> }> };
    }).gpu;
    let webgpuAdapter: Record<string, string> | null = null;
    if (gpu) {
      try {
        const adapter = await gpu.requestAdapter();
        if (adapter?.info) {
          webgpuAdapter = {
            vendor: String(adapter.info.vendor ?? ''),
            architecture: String(adapter.info.architecture ?? ''),
            device: String(adapter.info.device ?? ''),
            description: String(adapter.info.description ?? ''),
          };
        }
      } catch {
        webgpuAdapter = null;
      }
    }
    return { userAgent: navigator.userAgent, webglRenderer, webgpuAdapter };
  });
}

async function renderMatrixCells(page: Page, backend: MatrixBackend, includePng: boolean): Promise<SceneMetrics[]> {
  const cells: SceneMetrics[] = [];
  for (const colorMode of MODES) {
    for (const additiveBlend of [false, true]) {
      for (const bloom of [false, true]) {
        const label = `${colorMode}/${suffix(additiveBlend)}/${bloom ? 'bloom' : 'plain'}`;
        const options: MatrixCellOptions = { colorMode, additiveBlend, bloom, includePng };
        const cell = await page.evaluate((opts) => window.matrix.renderMatrix(opts), options);
        expect(cell.actualBackend, `${label} backend`).toBe(backend);
        expect(cell.colorMode, `${label} requested colour mode`).toBe(colorMode);
        expect(cell.additiveBlend, `${label} requested blend`).toBe(additiveBlend);
        expect(cell.bloom, `${label} requested bloom`).toBe(bloom);
        cells.push(cell);
      }
    }
  }
  return cells;
}

for (const backend of BACKENDS) {
  test.describe(`particle material matrix on ${backend} (#169)`, () => {
    test.skip(({ isMobile }) => isMobile, 'Fixed 480 × 360 material fixture runs on desktop Chromium');

    test('renders solid, velocity and age modes, lifetime fade, both blends and bloom on/off', async ({ page }, testInfo) => {
      test.setTimeout(180_000);
      const problems = collectProblems(page);
      const { available, init } = await startMatrix(page, backend);
      test.skip(!available, `${backend} unavailable on this origin (NOT_RUN)`);

      try {
        expect(init?.actual, init?.error ?? 'Matrix renderer backend').toBe(backend);
        const cells = await renderMatrixCells(page, backend, true);
        const byKey = new Map(cells.map(cell => [`${cell.colorMode}-${suffix(cell.additiveBlend)}-${cell.bloom ? 'bloom' : 'plain'}`, cell]));

        const fade = {
          normal: await page.evaluate(() => window.matrix.renderFadeStrip({ additiveBlend: false, includePng: true })),
          additive: await page.evaluate(() => window.matrix.renderFadeStrip({ additiveBlend: true, includePng: true })),
        };
        const blendNormal = await page.evaluate(() => window.matrix.renderBlendOverlap({ additiveBlend: false, includePng: true }));
        const blendAdditive = await page.evaluate(() => window.matrix.renderBlendOverlap({ additiveBlend: true, includePng: true }));

        // Every matrix cell is legible and uses the requested blend/depth state.
        for (const cell of cells) {
          const label = `${cell.colorMode}/${suffix(cell.additiveBlend)}/${cell.bloom ? 'bloom' : 'plain'}`;
          expect(cell.material, label).toEqual({
            blending: cell.additiveBlend ? 'additive' : 'normal',
            depthWrite: !cell.additiveBlend,
          });
          expect(cell.lit, `${label} total lit pixels`).toBeGreaterThan(4000);
          expect(cell.maxDelta, `${label} contrast`).toBeGreaterThan(100);
          for (const name of ['left', 'center', 'right']) {
            const metrics = region(cell, name);
            expect(metrics.lit, `${label} ${name} lit pixels`).toBeGreaterThan(500);
            expect(metrics.brightness, `${label} ${name} brightness`).toBeGreaterThan(100);
          }
          if (!cell.bloom) {
            // Lifetime fade: the right particle is at age 0.92 vs 0.5 on the left.
            expect(region(cell, 'right').brightness, `${label} fade dims the right particle`)
              .toBeLessThan(region(cell, 'left').brightness * 0.95);
          }
          if (cell.png) {
            expect(cell.png.startsWith('data:image/png;base64,'), `${label} frame readback`).toBe(true);
          }
        }

        // Bloom adds light while keeping the scene legible on both backends.
        for (const colorMode of MODES) {
          for (const additiveBlend of [false, true]) {
            const key = `${colorMode}-${suffix(additiveBlend)}`;
            const plain = byKey.get(`${key}-plain`)!;
            const glow = byKey.get(`${key}-bloom`)!;
            expect(glow.lit, `${key} bloom spreads glow`).toBeGreaterThan(plain.lit * 1.5);
            expect(glow.light, `${key} bloom adds light`).toBeGreaterThan(plain.light * 1.05);
            expect(glow.png).not.toBe(plain.png);
            for (const name of ['left', 'center', 'right']) {
              expect(region(glow, name).lit, `${key} bloom ${name} legible`).toBeGreaterThan(500);
              expect(region(glow, name).coreContrastPixels, `${key} bloom ${name} keeps local detail`).toBeGreaterThan(10);
            }
          }
        }

        // Colour-mode separation and fade on the plain frames, per blend setting.
        for (const additiveBlend of [false, true]) {
          const name = suffix(additiveBlend);
          const solid = byKey.get(`solid-${name}-plain`)!;
          const velocity = byKey.get(`velocity-${name}-plain`)!;
          const age = byKey.get(`age-${name}-plain`)!;

          const solidLeft = region(solid, 'left');
          const solidCenter = region(solid, 'center');
          const velocityLeft = region(velocity, 'left');
          const velocityCenter = region(velocity, 'center');
          const ageLeft = region(age, 'left');
          const ageCenter = region(age, 'center');
          const ageRight = region(age, 'right');

          // Solid: base colour on every particle, independent of speed.
          expect(Math.abs(solidCenter.brightness - solidLeft.brightness), `${name} solid centre matches left`)
            .toBeLessThan(solidLeft.brightness * 0.1);
          expect(redExcess(solidLeft), `${name} solid left is base red`).toBeGreaterThan(30);
          expect(redExcess(solidCenter), `${name} solid centre is base red`).toBeGreaterThan(30);
          expect(redExcess(region(solid, 'right')), `${name} solid right keeps the base hue`).toBeGreaterThan(20);

          // Velocity: the fast centre particle saturates the ramp to hot white.
          expect(velocityCenter.brightness, `${name} velocity centre is brighter`).toBeGreaterThan(velocityLeft.brightness * 1.25);
          expect(redExcess(velocityCenter), `${name} velocity centre loses the base hue`).toBeLessThan(25);
          expect(velocityCenter.mean[1] / velocityCenter.mean[0], `${name} velocity centre is whiter`)
            .toBeGreaterThan(velocityLeft.mean[1] / velocityLeft.mean[0] + 0.25);
          expect(redExcess(velocityLeft), `${name} velocity left stays base red`).toBeGreaterThan(30);

          // Age: lifeT 0.5 is cyan, lifeT 0.92 moves to warm orange and is dimmer.
          expect(cyanExcess(ageLeft), `${name} age left is cyan at mid-life`).toBeGreaterThan(30);
          expect(Math.abs(ageCenter.brightness - ageLeft.brightness), `${name} age centre matches left`)
            .toBeLessThan(ageLeft.brightness * 0.1);
          expect(ageRight.mean[0] - ageRight.mean[2], `${name} age right warms toward orange`).toBeGreaterThan(15);
          expect(cyanExcess(ageRight), `${name} age right is no longer cyan`).toBeLessThan(5);
          expect(ageRight.brightness, `${name} age right is dimmer`).toBeLessThan(ageLeft.brightness * 0.95);

          // The three modes are distinct from each other on the same scene.
          expect(velocityCenter.brightness, `${name} velocity differs from solid`).toBeGreaterThan(solidCenter.brightness * 1.25);
          expect(velocityCenter.brightness, `${name} velocity differs from age`).toBeGreaterThan(ageCenter.brightness * 1.15);
          expect(cyanExcess(ageLeft), `${name} age differs from solid`).toBeGreaterThan(cyanExcess(solidLeft) + 80);
          expect(Math.abs(redExcess(velocityLeft) - redExcess(solidLeft)), `${name} velocity keeps base colour at rest`).toBeLessThan(15);
        }

        // Lifetime fade strip: spawn ramp (0..0.08), hold (0.08..0.85), fade out and cull at 1.
        for (const [name, strip] of [['normal', fade.normal], ['additive', fade.additive]] as const) {
          expect(strip.actualBackend).toBe(backend);
          expect(strip.material).toEqual({ blending: name, depthWrite: name === 'normal' });
          const metrics = new Map(strip.regions.map(sample => [sample.label, sample.metrics]));
          const at = (label: string) => metrics.get(label)!;
          expect(strip.lit, `fade ${name} total lit`).toBeGreaterThan(4000);
          for (const label of ['0', '0.04', '0.5', '0.85', '0.92', '0.99']) {
            expect(at(label).lit, `fade ${name} age ${label} visible`).toBeGreaterThan(200);
          }
          expect(at('1').lit, `fade ${name} expired particle is culled`).toBe(0);
          expect(at('0').brightness, `fade ${name} spawn starts at partial intensity`).toBeGreaterThan(80);
          expect(at('0.04').brightness, `fade ${name} spawn ramp rises`).toBeGreaterThan(at('0').brightness * 1.1);
          expect(at('0.5').brightness, `fade ${name} full intensity`).toBeGreaterThan(at('0.04').brightness * 1.05);
          expect(at('0.85').brightness, `fade ${name} holds full intensity until fade-out`).toBeGreaterThan(at('0.5').brightness * 0.92);
          expect(at('0.85').brightness, `fade ${name} holds without overshoot`).toBeLessThan(at('0.5').brightness * 1.08);
          expect(at('0.92').brightness, `fade ${name} starts fading out`).toBeLessThan(at('0.85').brightness * 0.9);
          expect(at('0.99').brightness, `fade ${name} nearly respawned`).toBeLessThan(at('0.92').brightness * 0.55);
          expect(at('0.99').brightness, `fade ${name} still visible just before expiry`).toBeGreaterThan(20);
        }

        // Normal vs additive blend on the same overlapping pair (opacity 0.5).
        expect(blendNormal.material).toEqual({ blending: 'normal', depthWrite: true });
        expect(blendAdditive.material).toEqual({ blending: 'additive', depthWrite: false });
        expect(blendNormal.lit, 'overlap normal visible').toBeGreaterThan(2000);
        expect(blendAdditive.lit, 'overlap additive visible').toBeGreaterThan(2000);
        expect(blendAdditive.light, 'additive accumulates more light than normal blend').toBeGreaterThan(blendNormal.light * 1.05);
        expect(blendAdditive.png).not.toBe(blendNormal.png);

        // Attach representative frames from every mode to the Playwright report.
        for (const colorMode of MODES) {
          for (const bloom of [false, true]) {
            const cell = byKey.get(`${colorMode}-normal-${bloom ? 'bloom' : 'plain'}`)!;
            if (cell.png) {
              await testInfo.attach(`${backend}-${colorMode}-${bloom ? 'bloom' : 'plain'}.png`, {
                body: dataUrlBytes(cell.png),
                contentType: 'image/png',
              });
            }
          }
        }
        await testInfo.attach(`matrix-${backend}.json`, {
          body: JSON.stringify({
            backend,
            revision: REVISION,
            cells: cells.map(stripPng),
            fade: { normal: stripPng(fade.normal), additive: stripPng(fade.additive) },
            blend: { normal: stripPng(blendNormal), additive: stripPng(blendAdditive) },
          }, null, 2),
          contentType: 'application/json',
        });
      } finally {
        await page.evaluate(() => window.matrix.dispose());
      }
      expect(problems).toEqual([]);
    });
  });
}

for (const backend of BACKENDS) {
  test.describe(`Studio material smoke on ${backend} (#169)`, () => {
    test.skip(({ isMobile }) => isMobile, 'Studio smoke runs on desktop Chromium');

    test('paused Studio redraws solid, velocity, age, bloom and additive blend through the real UI', async ({ page }, testInfo) => {
      test.setTimeout(240_000);
      const problems = collectProblems(page);
      const available = await probeCapabilities(page);
      test.skip(!available[backend], `${backend} unavailable on this origin (NOT_RUN)`);

      await page.setViewportSize({ width: 850, height: 600 });
      await page.goto(backend === 'webgl2' ? '/?webgl=1' : '/');
      const expectedLabel = backend === 'webgl2' ? 'WebGL2' : 'WebGPU';
      await expect(page.locator('#actual-backend')).toHaveText(expectedLabel, { timeout: 60_000 });
      await expect(page.locator('#runtime-phase-label')).toHaveText('READY', { timeout: 60_000 });

      // Deterministic look on the default preset: fixed particle colour, faster
      // motion so velocity modes separate within a short run before pausing.
      await openStudioTab(page, 'sim');
      await page.locator('#particle-count-exact').fill('12000');
      await page.locator('#particle-count-exact').press('Enter');
      await page.locator('#speed').fill('2.5');
      await openStudioTab(page, 'visual');
      await page.locator('#visual-particle-color').fill('#ff3b3b');
      await page.waitForTimeout(1200);
      await page.locator('#toggle-preview').click();
      await expect(page.locator('#toggle-preview')).toHaveAttribute('aria-label', 'Tiếp tục xem trước');
      await expect(page.locator('#runtime-phase-label')).toHaveText('READY');

      await expect(page.locator('#studio-color-mode')).toBeEnabled();
      await expect(page.locator('#bloomEnabled')).toBeEnabled();
      for (const mode of MODES) {
        await expect(page.locator(`#studio-color-mode option[value="${mode}"]`)).toBeEnabled();
      }

      await page.locator('#studio-color-mode').selectOption('solid');
      const solid = await captureStudioPng(page);
      await page.locator('#studio-color-mode').selectOption('velocity');
      const velocity = await captureStudioPng(page);
      // This part of the viewport is left of the Inspector and clear of the HUD.
      const clip = { x: 230, y: 145, width: 195, height: 250 };
      const velocityPreview = await page.screenshot({ clip });
      await page.locator('#studio-color-mode').selectOption('age');
      await expect.poll(async () => {
        const preview = await page.screenshot({ clip });
        return changedPixels(page, velocityPreview, preview);
      }, { message: 'The paused preview must redraw before any PNG capture', timeout: 15_000 }).toBeGreaterThan(100);
      const age = await captureStudioPng(page);
      await page.locator('#bloomEnabled').check();
      const ageBloom = await captureStudioPng(page);
      await page.locator('#bloomEnabled').uncheck();
      await page.locator('#studio-color-mode').selectOption('solid');
      const solidRepeat = await captureStudioPng(page);
      await page.locator('#additive-blend').check();
      const additive = await captureStudioPng(page);

      // Paused throughout: no simulation resume and no backend change.
      await expect(page.locator('#toggle-preview')).toHaveAttribute('aria-label', 'Tiếp tục xem trước');
      await expect(page.locator('#actual-backend')).toHaveText(expectedLabel);
      await expect(page.locator('#runtime-phase-label')).toHaveText('READY');

      const frames = {
        solid: await measurePng(page, solid),
        velocity: await measurePng(page, velocity),
        age: await measurePng(page, age),
        ageBloom: await measurePng(page, ageBloom),
        solidRepeat: await measurePng(page, solidRepeat),
        additive: await measurePng(page, additive),
      };
      for (const [name, frame] of Object.entries(frames)) {
        expect(frame.width, `${name} width`).toBe(850);
        expect(frame.height, `${name} height`).toBe(600);
        expect(frame.lit, `${name} visible particles`).toBeGreaterThan(1000);
      }
      // Solid mode is base red; velocity shifts toward white/cyan; age shifts blue.
      expect(frames.solid.mean[0] - Math.max(frames.solid.mean[1], frames.solid.mean[2]), 'solid base red').toBeGreaterThan(30);
      expect(frames.velocity.light, 'velocity mode is brighter than solid').toBeGreaterThan(frames.solid.light * 1.02);
      expect(
        frames.solid.mean[0] - Math.max(frames.solid.mean[1], frames.solid.mean[2]),
        'velocity mode shifts away from the base hue',
      ).toBeGreaterThan(frames.velocity.mean[0] - Math.max(frames.velocity.mean[1], frames.velocity.mean[2]) + 15);
      expect(frames.age.mean[2] - frames.age.mean[0], 'age mode is blue/cyan').toBeGreaterThan(20);

      const solidVsAge = await changedPixels(page, solid, age);
      const solidVsVelocity = await changedPixels(page, solid, velocity);
      const velocityVsAge = await changedPixels(page, velocity, age);
      expect(solidVsAge, 'solid and age frames differ').toBeGreaterThan(1000);
      expect(solidVsVelocity, 'solid and velocity frames differ').toBeGreaterThan(100);
      expect(velocityVsAge, 'velocity and age frames differ').toBeGreaterThan(1000);

      // Bloom adds light to the age frame while remaining legible.
      expect(frames.ageBloom.light, 'bloom adds light').toBeGreaterThan(frames.age.light * 1.05);
      expect(frames.ageBloom.lit, 'bloom spreads visible glow').toBeGreaterThan(frames.age.lit);
      expect(frames.ageBloom.localContrastPixels, 'bloom keeps particle detail visible').toBeGreaterThan(1000);

      // Turning bloom and blend back restores the paused solid frame.
      expect(Math.abs(frames.solidRepeat.light - frames.solid.light), 'bloom off restores the plain frame')
        .toBeLessThan(frames.solid.light * 0.02);
      expect(frames.additive.light, 'additive blend accumulates more light').toBeGreaterThan(frames.solidRepeat.light * 1.05);
      const solidVsAdditive = await changedPixels(page, solidRepeat, additive);
      expect(solidVsAdditive, 'additive frame differs from normal blend').toBeGreaterThan(1000);
      expect(await page.locator('#additive-blend').isChecked()).toBe(true);

      await testInfo.attach(`${backend}-studio-solid.png`, { body: solid, contentType: 'image/png' });
      await testInfo.attach(`${backend}-studio-age.png`, { body: age, contentType: 'image/png' });
      await testInfo.attach(`${backend}-studio-age-bloom.png`, { body: ageBloom, contentType: 'image/png' });
      await testInfo.attach(`${backend}-studio-additive.png`, { body: additive, contentType: 'image/png' });
      await testInfo.attach(`studio-${backend}.json`, {
        body: JSON.stringify({
          backend,
          actualLabel: expectedLabel,
          revision: REVISION,
          preset: {
            base: 'default v2 attractor preset with particle colour #ff3b3b, particle count 12000, speed 2.5',
            background: '#07111f',
          },
          frames,
          changedPixels: { solidVsAge, solidVsVelocity, velocityVsAge, solidVsAdditive },
        }, null, 2),
        contentType: 'application/json',
      });
      expect(problems).toEqual([]);
    });
  });
}

test('writes particle material matrix and Studio evidence @evidence', async ({ page }, testInfo) => {
  test.skip(testInfo.project.use.isMobile === true, 'Hardware evidence is collected once on desktop Chromium');
  test.setTimeout(300_000);
  const problems = collectProblems(page);
  const evidenceDir = testInfo.outputPath('material-evidence');
  const screenshotDir = path.join(evidenceDir, 'screenshots');
  await mkdir(screenshotDir, { recursive: true });

  const environment = await readEnvironment(page);
  const summary: {
    issue: number;
    revision: string;
    recordedAt: string;
    environment: EnvironmentInfo;
    backends: Record<string, unknown>;
  } = {
    issue: 169,
    revision: REVISION,
    recordedAt: new Date().toISOString(),
    environment,
    backends: {},
  };

  for (const backend of BACKENDS) {
    const { available, init } = await startMatrix(page, backend);
    if (!available) {
      summary.backends[backend] = { status: 'NOT_RUN', reason: `${backend} unavailable on this origin` };
      continue;
    }
    try {
      expect(init?.actual, init?.error ?? 'Matrix renderer backend').toBe(backend);
      await page.setViewportSize({ width: 480, height: 360 });
      const cells = await renderMatrixCells(page, backend, true);
      for (const cell of cells) {
        if (!cell.png) continue;
        const file = `matrix-${backend}-${cell.colorMode}-${suffix(cell.additiveBlend)}-${cell.bloom ? 'bloom' : 'plain'}.png`;
        await writeFile(path.join(screenshotDir, file), dataUrlBytes(cell.png));
      }
      const fadeNormal = await page.evaluate(() => window.matrix.renderFadeStrip({ additiveBlend: false, includePng: true }));
      const fadeAdditive = await page.evaluate(() => window.matrix.renderFadeStrip({ additiveBlend: true, includePng: true }));
      const blendNormal = await page.evaluate(() => window.matrix.renderBlendOverlap({ additiveBlend: false, includePng: true }));
      const blendAdditive = await page.evaluate(() => window.matrix.renderBlendOverlap({ additiveBlend: true, includePng: true }));
      if (fadeNormal.png) await writeFile(path.join(screenshotDir, `fade-${backend}-normal.png`), dataUrlBytes(fadeNormal.png));
      if (fadeAdditive.png) await writeFile(path.join(screenshotDir, `fade-${backend}-additive.png`), dataUrlBytes(fadeAdditive.png));
      if (blendNormal.png) await writeFile(path.join(screenshotDir, `blend-${backend}-normal.png`), dataUrlBytes(blendNormal.png));
      if (blendAdditive.png) await writeFile(path.join(screenshotDir, `blend-${backend}-additive.png`), dataUrlBytes(blendAdditive.png));

      // Studio-facing frame captures through the real production UI/PNG path.
      await page.setViewportSize({ width: 850, height: 600 });
      await page.goto(backend === 'webgl2' ? '/?webgl=1' : '/');
      const expectedLabel = backend === 'webgl2' ? 'WebGL2' : 'WebGPU';
      await expect(page.locator('#actual-backend')).toHaveText(expectedLabel, { timeout: 60_000 });
      await expect(page.locator('#runtime-phase-label')).toHaveText('READY', { timeout: 60_000 });
      await openStudioTab(page, 'sim');
      await page.locator('#particle-count-exact').fill('12000');
      await page.locator('#particle-count-exact').press('Enter');
      await page.locator('#speed').fill('2.5');
      await openStudioTab(page, 'visual');
      await page.locator('#visual-particle-color').fill('#ff3b3b');
      await page.waitForTimeout(1200);
      await page.locator('#toggle-preview').click();
      await expect(page.locator('#toggle-preview')).toHaveAttribute('aria-label', 'Tiếp tục xem trước');
      await page.locator('#studio-color-mode').selectOption('solid');
      const studioSolid = await captureStudioPng(page);
      await page.locator('#studio-color-mode').selectOption('velocity');
      const studioVelocity = await captureStudioPng(page);
      await page.locator('#studio-color-mode').selectOption('age');
      const studioAge = await captureStudioPng(page);
      await page.locator('#bloomEnabled').check();
      const studioBloom = await captureStudioPng(page);
      await page.locator('#bloomEnabled').uncheck();
      await page.locator('#studio-color-mode').selectOption('solid');
      await page.locator('#additive-blend').check();
      const studioAdditive = await captureStudioPng(page);
      await writeFile(path.join(screenshotDir, `studio-${backend}-solid.png`), studioSolid);
      await writeFile(path.join(screenshotDir, `studio-${backend}-velocity.png`), studioVelocity);
      await writeFile(path.join(screenshotDir, `studio-${backend}-age.png`), studioAge);
      await writeFile(path.join(screenshotDir, `studio-${backend}-age-bloom.png`), studioBloom);
      await writeFile(path.join(screenshotDir, `studio-${backend}-additive.png`), studioAdditive);
      await page.screenshot({ path: path.join(screenshotDir, `studio-${backend}-ui.png`) });
      const studioFrames = {
        solid: await measurePng(page, studioSolid),
        velocity: await measurePng(page, studioVelocity),
        age: await measurePng(page, studioAge),
        ageBloom: await measurePng(page, studioBloom),
        additive: await measurePng(page, studioAdditive),
      };
      summary.backends[backend] = {
        status: 'CAPTURED',
        init,
        cells: cells.map(stripPng),
        fade: { normal: stripPng(fadeNormal), additive: stripPng(fadeAdditive) },
        blend: { normal: stripPng(blendNormal), additive: stripPng(blendAdditive) },
        studio: {
          actualLabel: expectedLabel,
          preset: 'default v2 attractor with particle colour #ff3b3b, count 12000, speed 2.5, background #07111f',
          frames: studioFrames,
        },
      };
      await testInfo.attach(`${backend}-evidence.json`, {
        body: JSON.stringify(summary.backends[backend], null, 2),
        contentType: 'application/json',
      });
    } finally {
      // The Studio capture step navigates away from the matrix fixture page.
      await page.evaluate(() => window.matrix?.dispose());
    }
  }

  expect(problems).toEqual([]);
  const summaryPath = path.join(evidenceDir, 'particle-material-matrix.json');
  await writeFile(summaryPath, JSON.stringify(summary, null, 2));
  await testInfo.attach('material-capture-summary', { path: summaryPath, contentType: 'application/json' });
});
