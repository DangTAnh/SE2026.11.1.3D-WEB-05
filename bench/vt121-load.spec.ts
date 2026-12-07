import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { cpus, platform, release, totalmem } from 'node:os';
import { cloneConfig, DEFAULT_CONFIG } from '../src/presets/preset.ts';

const pool = 10;
const jobs = 200;
const profile = process.env.VT121_PROFILE === '1';
type ProfileWindow = Window & {
  vt121Phases: Record<string, number[]>;
  vt121Measure: (phase: string, operation: () => unknown) => unknown;
};

function quantiles(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.ceil(sorted.length * p) - 1];
  return { p50: at(.5), p90: at(.9), p95: at(.95), p99: at(.99) };
}

test('VT121 browser/port integration 200 submitted tasks, pool10 @evidence @vt121load', async ({ browser }) => {
  test.setTimeout(240000);
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: process.env.VT121_ROOT ?? '.', encoding: 'utf8',
  }).trim();
  const contexts = await Promise.all(Array.from({ length: pool }, () => browser.newContext({
    baseURL: 'http://127.0.0.1:4173', viewport: { width: 1440, height: 1000 },
  })));
  try {
    const pages = await Promise.all(contexts.map(context => context.newPage()));
    await Promise.all(pages.map(async page => {
      if (profile) {
        await page.addInitScript(() => {
          const target = window as unknown as ProfileWindow;
          target.vt121Phases = {};
          target.vt121Measure = (phase, operation) => {
            const start = performance.now();
            const record = () => (target.vt121Phases[phase] ??= []).push(performance.now() - start);
            if (phase === 'fileRead') {
              return Promise.resolve().then(operation).finally(record);
            }
            try { return operation(); } finally { record(); }
          };
        });
      }
      await page.goto('/tests/e2e/fixtures/renderer-port.html');
      await expect(page.locator('#speed')).toHaveValue('1.2');
    }));

    const document = { schemaVersion: 2, app: '3D-WEB-05', name: 'browser load', config: cloneConfig(DEFAULT_CONFIG) };
    document.config.simulation.speed = 2;
    document.config.mode = 'vortex';
    const buffer = Buffer.from(JSON.stringify(document));
    const operation = async (page: typeof pages[number], phases: Record<string, number>) => {
      let mark = performance.now();
      const lap = (phase: string) => {
        const end = performance.now();
        phases[phase] = end - mark;
        mark = end;
      };
      await page.locator('#preset-file').setInputFiles({ name: 'load.json', mimeType: 'application/json', buffer });
      lap('fileInput');
      await expect(page.locator('#speed')).toHaveValue('2');
      lap('importAssertion');
      const undo = page.getByRole('button', { name: 'Undo import', exact: true });
      await undo.click();
      lap('undoClick');
      await expect(page.locator('#speed')).toHaveValue('1.2');
      await expect(undo).toBeDisabled();
      lap('finalAssertions');
    };

    await Promise.all(pages.map(page => operation(page, {})));
    if (profile) {
      await Promise.all(pages.map(page => page.evaluate(() => {
        (window as unknown as ProfileWindow).vt121Phases = {};
      })));
    }

    const submitted = performance.now();
    let next = 0;
    const raw: Array<{
      id: number; slot: number; latencyMs: number; serviceMs: number; queueMs: number;
      phases: Record<string, number>; error?: string;
    }> = [];
    await Promise.all(pages.map(async (page, slot) => {
      while (next < jobs) {
        const id = next++;
        const begin = performance.now();
        const phases = {};
        let error: string | undefined;
        try { await operation(page, phases); }
        catch (fault) { error = fault instanceof Error ? fault.message : String(fault); }
        const end = performance.now();
        raw.push({ id, slot, latencyMs: end - submitted, serviceMs: end - begin,
          queueMs: begin - submitted, phases, error });
      }
    }));
    const durationMs = performance.now() - submitted;
    const errors = raw.filter(result => result.error).length;
    const browserProfile = profile ? await Promise.all(pages.map(page => page.evaluate(
      () => (window as unknown as ProfileWindow).vt121Phases,
    ))) : undefined;
    console.log(JSON.stringify({
      type: 'vt121-browser-round', sha, timestamp: new Date().toISOString(),
      node: process.version, os: platform() + ' ' + release(), cpu: cpus()[0]?.model,
      logicalCpus: cpus().length, ramBytes: totalmem(), browser: browser.version(),
      transport: 'Vite normal loopback HTTP', instrumentation: profile,
      workload: '200 submitted UI import/Undo tasks, max 10 active browser contexts, FakeRenderer',
      inputBytes: buffer.byteLength, jobs, pool, warmups: pool,
      boundary: 'common monotonic enqueue to restored speed and disabled Undo assertions (or error)',
      quantile: 'nearest rank', latencyMs: quantiles(raw.map(result => result.latencyMs)),
      queueMs: quantiles(raw.map(result => result.queueMs)),
      serviceMs: quantiles(raw.map(result => result.serviceMs)),
      durationMs, throughputJobsPerSec: jobs / (durationMs / 1000), errors, errorRate: errors / jobs,
      realUserSlo: 'NOT_VERIFIED', browserProfile, raw,
    }));
    expect(raw).toHaveLength(200);
    expect(errors).toBe(0);
    if (profile) {
      for (const metrics of browserProfile!) {
        for (const phase of ['jsonParse', 'schemaValidation', 'snapshot', 'applyConfig',
          'uiSynchronization', 'fileRead', 'importTransaction', 'undoRestoration']) {
          expect(metrics[phase]?.length).toBeGreaterThan(0);
        }
      }
    }
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});
