/**
 * #137 — bloom, after-image trails and camera presets on the production
 * adapter, per backend. Evidence is the composited canvas (screenshots) and
 * the renderer's own draw calls; backend availability is probed, never assumed.
 * On this project's CI and most dev machines WebGL2 is SwiftShader (software),
 * not physical-GPU acceptance; WebGPU runs only where Chromium exposes an adapter.
 */
import { expect, test, type Page } from '@playwright/test';
import type { VisualEffectsState } from '../../src/core/types/visual.ts';
import { probeCapabilities } from './support/capabilities.ts';

const FIXTURE = '/tests/e2e/fixtures/visual-effects.html';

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

/** Light (summed channel distance from the background corner) and lit pixel count of the canvas. */
async function measure(page: Page): Promise<{ png: Buffer; light: number; lit: number }> {
  const png = await page.locator('#host canvas').screenshot();
  const result = await page.evaluate(async base64 => {
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    image.close();
    const { data } = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
    let light = 0;
    let lit = 0;
    for (let i = 0; i < data.length; i += 4) {
      const delta = Math.abs(data[i] - data[0]) + Math.abs(data[i + 1] - data[1]) + Math.abs(data[i + 2] - data[2]);
      light += delta;
      if (delta >= 30) lit += 1;
    }
    return { light, lit };
  }, png.toString('base64'));
  return { png, ...result };
}

async function measureAdapterCapture(page: Page): Promise<{ width: number; height: number; lit: number }> {
  return page.evaluate(async () => {
    const capture = await window.fx.capturePng();
    const image = await createImageBitmap(new Blob([Uint8Array.from(capture.bytes).buffer], { type: 'image/png' }));
    const canvas = new OffscreenCanvas(image.width, image.height);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    image.close();
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let lit = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i]! > 15 || data[i + 1]! > 15 || data[i + 2]! > 15) lit += 1;
    }
    return { width: capture.width, height: capture.height, lit };
  });
}

/** Runs, pauses, and measures the first paused frame and the settled one. */
async function pauseAfterMotion(page: Page, captureAdapter = false, settleTimeoutMs = 30_000) {
  const running = await page.evaluate(async () => {
    window.fx.start();
    await window.fx.animationFrames(30);
    const status = window.fx.status();
    window.fx.pause();
    await window.fx.presented();
    return status;
  });
  const paused = await measure(page);
  const captured = captureAdapter ? await measureAdapterCapture(page) : undefined;
  await page.evaluate(timeoutMs => window.fx.idle(10, timeoutMs), settleTimeoutMs);
  const settled = await measure(page);
  return { running, paused, settled, captured };
}

/** Pixels whose channels differ by at least 30 (summed) between two canvas screenshots. */
async function changedPixels(page: Page, a: Buffer, b: Buffer): Promise<number> {
  return page.evaluate(async ([first, second]) => {
    const decode = async (base64: string) => {
      const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      image.close();
      return ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data;
    };
    const [x, y] = await Promise.all([decode(first), decode(second)]);
    let changed = 0;
    for (let i = 0; i < x.length; i += 4) {
      if (Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2]) >= 30) changed += 1;
    }
    return changed;
  }, [a.toString('base64'), b.toString('base64')] as const);
}

async function apply(page: Page, patch: Partial<VisualEffectsState>): Promise<void> {
  await page.evaluate(async p => { window.fx.applyVisualEffects(p); await window.fx.presented(); }, patch);
}

for (const backend of ['webgl2', 'webgpu'] as const) {
  test.describe(`visual effects on ${backend} (#137)`, () => {
    test.skip(({ isMobile }) => isMobile, 'Fixed 640 × 480 adapter fixture runs on desktop Chromium');

    test.beforeEach(async ({ page }) => {
      const available = await probeCapabilities(page);
      test.skip(!available[backend], `${backend} unavailable on this origin (NOT_RUN)`);
      await page.goto(FIXTURE);
      const status = await page.evaluate(b => window.fx.init({ backend: b }), backend);
      expect(status.actual).toBe(backend);
      // A few running frames spread the cloud, then a paused still frame.
      await page.evaluate(async () => {
        window.fx.start();
        await window.fx.animationFrames(20);
        window.fx.pause();
        await window.fx.presented();
      });
    });

    test.afterEach(async ({ page }) => {
      await page.evaluate(() => window.fx?.dispose());
    });

    test('bloom adds light on a paused frame, then direct rendering returns', async ({ page }, info) => {
      test.setTimeout(90_000);
      const problems = collectProblems(page);
      const plain = await measure(page);
      const captured = await measureAdapterCapture(page);
      expect(captured).toMatchObject({ width: 640, height: 480 });
      expect(captured.lit, 'adapter PNG must decode to a non-background rendered frame').toBeGreaterThan(100);
      const plainDraws = await page.evaluate(async () => {
        const before = window.fx.draws();
        window.fx.applyVisualEffects({});
        await window.fx.presented();
        const after = window.fx.draws();
        return { scene: after.sceneDraws - before.sceneDraws, all: after.allDraws - before.allDraws };
      });
      // Zero-cost bypass: with bloom and trails off only the scene is drawn.
      expect(plainDraws.all).toBe(plainDraws.scene);

      const drawsBefore = await page.evaluate(() => window.fx.draws());
      await apply(page, { bloomEnabled: true, bloomStrength: 2, bloomThreshold: 0, bloomRadius: 0.4 });
      const drawsAfter = await page.evaluate(() => window.fx.draws());
      expect(drawsAfter.allDraws - drawsBefore.allDraws).toBeGreaterThan(drawsAfter.sceneDraws - drawsBefore.sceneDraws);
      const bloomCapture = await measureAdapterCapture(page);
      expect(bloomCapture).toMatchObject({ width: 640, height: 480 });
      expect(bloomCapture.lit, 'paused bloom capture must decode to visible scene pixels').toBeGreaterThan(100);
      const bloom = await measure(page);
      await info.attach(`${backend}-plain.png`, { body: plain.png, contentType: 'image/png' });
      await info.attach(`${backend}-bloom.png`, { body: bloom.png, contentType: 'image/png' });
      expect(bloom.light, 'bloom must add light to the paused cloud').toBeGreaterThan(plain.light * 1.05);
      expect(bloom.lit, 'bloom must spread glow beyond the sprites').toBeGreaterThan(plain.lit);

      // Paused: one frame for the edit, then the preview stops drawing.
      await page.evaluate(() => window.fx.idle());

      await apply(page, { bloomEnabled: false });
      const restored = await measure(page);
      expect(Math.abs(restored.light - plain.light)).toBeLessThan(plain.light * 0.01);
      const offDraws = await page.evaluate(async () => {
        const before = window.fx.draws();
        window.fx.applyVisualEffects({});
        await window.fx.presented();
        const after = window.fx.draws();
        return { scene: after.sceneDraws - before.sceneDraws, all: after.allDraws - before.allDraws };
      });
      expect(offDraws.all).toBe(offDraws.scene);

      expect(await page.evaluate(() => window.fx.status())).toMatchObject({
        actual: backend, running: false, gpuTimingAvailable: false, gpuTimeMs: null,
      });
      expect(problems).toEqual([]);
    });

    test('trails smear motion while running and settle on a paused frame', async ({ page }, info) => {
      test.setTimeout(90_000);
      const problems = collectProblems(page);
      const still = await measure(page);

      await apply(page, { trailsEnabled: true, trailsDamping: 0.95 });
      // A still scene converges to itself; the adapter keeps drawing only until then.
      await page.evaluate(() => window.fx.idle(10, 30_000));
      const settled = await measure(page);
      expect(Math.abs(settled.light - still.light)).toBeLessThan(still.light * 0.03);

      // Control: without trails a paused frame is final, so nothing changes after it.
      await apply(page, { trailsEnabled: false });
      const crispPause = await pauseAfterMotion(page);
      const crispChanged = await changedPixels(page, crispPause.paused.png, crispPause.settled.png);
      expect(crispChanged).toBeLessThan(50);

      await apply(page, { trailsEnabled: true, trailsDamping: 0.98 });
      const trailPause = await pauseAfterMotion(page, true, 60_000);
      const trailCapture = trailPause.captured!;
      expect(trailCapture).toMatchObject({ width: 640, height: 480 });
      expect(trailCapture.lit, 'captured post-processed frame must contain rendered pixels').toBeGreaterThan(100);
      await info.attach(`${backend}-trails.png`, { body: trailPause.paused.png, contentType: 'image/png' });
      // The first paused frame still carries the after-image of the motion;
      // the adapter keeps drawing until it has faded into the still scene.
      const trailChanged = await changedPixels(page, trailPause.paused.png, trailPause.settled.png);
      info.annotations.push({ type: 'pixels', description: `changed after pause: crisp ${crispChanged}, trails ${trailChanged}` });
      expect(trailChanged, 'trails must leave an after-image of the motion').toBeGreaterThan(Math.max(500, crispChanged * 10));
      expect(trailPause.running).toMatchObject({ actual: backend, running: true });
      // Compute timing is unaffected by post-processing (INV-1).
      if (trailPause.running.gpuTimingAvailable) expect(trailPause.running.gpuTimeMs).toBeGreaterThan(0);
      else expect(trailPause.running.gpuTimeMs).toBeNull();
      expect(problems).toEqual([]);
    });

    test('camera presets move with an eased transition while paused', async ({ page }, info) => {
      test.setTimeout(90_000);
      const problems = collectProblems(page);
      const orbit = await measure(page);
      const start = await page.evaluate(() => window.fx.camera());
      expect(start.distance).toBeCloseTo(30, 0);

      const poses: Record<string, (p: [number, number, number]) => void> = {
        top: p => { expect(p[1]).toBeCloseTo(30, 0); expect(Math.hypot(p[0], p[2])).toBeLessThan(0.5); },
        side: p => { expect(p[0]).toBeCloseTo(30, 0); expect(Math.hypot(p[1], p[2])).toBeLessThan(0.5); },
        closeup: p => { expect(Math.hypot(...p)).toBeCloseTo(12, 0); expect(p[2]).toBeGreaterThan(0); },
        orbit: p => { expect(p[2]).toBeCloseTo(30, 0); expect(Math.hypot(p[0], p[1])).toBeLessThan(0.5); },
      };
      for (const [preset, check] of Object.entries(poses)) {
        const midway = await page.evaluate(async name => {
          const before = window.fx.draws().sceneDraws;
          window.fx.setCameraPreset(name as 'orbit' | 'top' | 'side' | 'closeup');
          await window.fx.animationFrames(4);
          return { draws: window.fx.draws().sceneDraws - before, camera: window.fx.camera() };
        }, preset);
        // The transition draws frames even though the simulation is paused.
        expect(midway.draws).toBeGreaterThan(1);
        await page.evaluate(() => window.fx.idle());
        const camera = await page.evaluate(() => window.fx.camera());
        check(camera.position);
        if (preset === 'top') {
          const top = await measure(page);
          await info.attach(`${backend}-top.png`, { body: top.png, contentType: 'image/png' });
          expect(top.png.equals(orbit.png)).toBe(false);
        }
      }
      expect(await page.evaluate(() => window.fx.status())).toMatchObject({ actual: backend, running: false, gpuTimeMs: null });
      expect(problems).toEqual([]);
    });

    test('paused orbit drag leaves simulation unchanged, settles trails and stops redraws', async ({ page }) => {
      test.setTimeout(120_000);
      const problems = collectProblems(page);
      await apply(page, { trailsEnabled: true, trailsDamping: 0.95 });
      await page.evaluate(() => window.fx.idle(10, 60_000));
      const before = await page.evaluate(() => ({
        camera: window.fx.camera().position,
        computes: window.fx.computeCalls(),
        draws: window.fx.draws().sceneDraws,
      }));
      const canvas = page.locator('#host canvas');
      const box = await canvas.boundingBox();
      expect(box).not.toBeNull();
      const x = box!.x + box!.width / 2;
      const y = box!.y + box!.height / 2;
      await page.mouse.move(x - 70, y - 20);
      await page.mouse.down();
      await page.mouse.move(x + 100, y + 45, { steps: 8 });
      await page.mouse.up();
      await page.evaluate(() => window.fx.idle(30, 90_000));
      const settled = await page.evaluate(() => ({
        camera: window.fx.camera().position,
        computes: window.fx.computeCalls(),
        draws: window.fx.draws().sceneDraws,
        status: window.fx.status(),
      }));
      expect(settled.status.running).toBe(false);
      expect(settled.computes, 'paused camera motion must not step GPU simulation buffers').toBe(before.computes);
      expect(Math.hypot(...settled.camera.map((value, index) => value - before.camera[index]!))).toBeGreaterThan(2);
      expect(settled.draws).toBeGreaterThan(before.draws);
      const withTrails = await measure(page);
      await apply(page, { trailsEnabled: false });
      const direct = await measure(page);
      expect(await changedPixels(page, withTrails.png, direct.png), 'trails should converge to the settled camera view').toBeLessThan(50);
      await page.evaluate(() => window.fx.animationFrames(15));
      const finalDraws = await page.evaluate(() => window.fx.draws().sceneDraws);
      expect(finalDraws).toBe(settled.draws + 1);
      expect(problems).toEqual([]);
    });

    test('capabilities and capture follow replacement; stale pending capture is cancelled', async ({ page }) => {
      test.setTimeout(90_000);
      const problems = collectProblems(page);
      await apply(page, { bloomEnabled: true, bloomStrength: 2 });
      const replaced = await page.evaluate(async () => {
        const result = await window.fx.replaceWithPendingCapture('webgl2');
        return { ...result, capabilities: window.fx.capabilities() };
      });
      expect(replaced.status.actual).toBe('webgl2');
      expect(replaced.staleReason).toBe('cancelled');
      expect(replaced.capabilities).toMatchObject({ bloom: true, trails: true, pngCapture: true });
      const fresh = await measureAdapterCapture(page);
      expect(fresh).toMatchObject({ width: 640, height: 480 });
      expect(fresh.lit, 'replacement renderer must produce a fresh visible PNG').toBeGreaterThan(100);
      expect(problems).toEqual([]);
    });
  });
}
