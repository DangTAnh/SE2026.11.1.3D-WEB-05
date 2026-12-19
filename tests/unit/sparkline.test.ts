import { expect, test } from 'vitest';
import { createRendererRuntimeState } from '../../src/ui/state/runtimeState.ts';
import type { RendererStatus } from '../../src/core/renderer/RendererPort.ts';
import { awaitingStudio } from '../support/studioDependency.ts';

const live: RendererStatus = {
  actual: 'webgl2', requested: 'auto', running: true, fps: 60, fpsAgeMs: 0,
  gpuTimingAvailable: true, gpuTimeMs: 2, measurementAgeMs: 0,
};

const gaps = [
  { gpuTimeMs: null }, { gpuTimingAvailable: false }, { running: false },
  { measurementAgeMs: 2001 }, { gpuTimeMs: 0 }, { gpuTimeMs: NaN },
];

test.each(gaps)('a GPU reading with %j projects to a gap, never zero', patch => {
  expect(createRendererRuntimeState({ ...live, ...patch })).toMatchObject({
    gpuTimingAvailable: false, gpuTimeMs: null,
  });
});

test('FPS freshness and GPU timing freshness remain independent (#55, INV-1)', () => {
  expect(createRendererRuntimeState({ ...live, fpsAgeMs: 2001 })).toMatchObject({
    fps: null,
    gpuTimingAvailable: true,
    gpuTimeMs: 2,
  });
  expect(createRendererRuntimeState({ ...live, measurementAgeMs: 2001 })).toMatchObject({
    fps: 60,
    gpuTimingAvailable: false,
    gpuTimeMs: null,
  });
});

// Minimal SVG attribute sink. Exercise the actual generator without a DOM shim.
async function chart() {
  const path = '../../src/ui/overlays/sparkline.ts';
  const { createSparkline }: {
    createSparkline(path: Pick<SVGPathElement, 'setAttribute' | 'removeAttribute'>, span: number): {
      sample(value: number | null): void;
      clear(): void;
    };
  } = await import(path);
  const attributes = new Map<string, string>();
  const history = createSparkline({
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    removeAttribute: (name: string) => attributes.delete(name),
  }, 0.1);
  return {
    sample: (value: number | null) => history.sample(value),
    clear: () => history.clear(),
    data: () => attributes.get('d'),
    // Only absolute moves and lines locate samples. A relative tick marks a lone point.
    points: () => Array.from((attributes.get('d') ?? '').matchAll(/([ML])([\d.]+) ([\d.]+)/g),
      ([, command, x, y]) => ({ command, x: Number(x), y: Number(y) })),
  };
}

test.skipIf(awaitingStudio)('Studio keeps 60 time slots including missing polls and evicts the oldest value', async () => {
  const graph = await chart();
  graph.sample(100);
  for (let i = 1; i < 60; i++) graph.sample(2);
  expect(graph.points()).toHaveLength(60);
  expect(graph.points()[0].x).toBe(0);
  graph.sample(null);
  const remaining = graph.points();
  expect(remaining).toHaveLength(59);
  expect(new Set(remaining.map(p => p.y)).size).toBe(1);
  expect(remaining[0].x).toBe(0);
  expect(remaining.at(-1)!.x).toBeLessThan(96);
  for (let i = 0; i < 59; i++) graph.sample(null);
  expect(graph.data()).toBeUndefined();
  graph.sample(3);
  expect(graph.points()).toMatchObject([{ command: 'M', x: 96 }]);
  graph.clear();
  expect(graph.data()).toBeUndefined();
});

test.skipIf(awaitingStudio)('Studio starts a new segment after a gap without pulling the scale towards zero', async () => {
  const graph = await chart();
  graph.sample(2);
  graph.sample(2);
  const baseline = graph.points()[0].y;
  for (const patch of gaps) graph.sample(createRendererRuntimeState({ ...live, ...patch }).gpuTimeMs);
  graph.sample(2);
  graph.sample(2);
  const points = graph.points();
  expect(points.map(p => p.command)).toEqual(['M', 'L', 'M', 'L']);
  expect(points[2].x - points[1].x).toBeCloseTo((gaps.length + 1) * (points[1].x - points[0].x), 1);
  expect(points.every(p => p.y === baseline)).toBe(true);
  expect(graph.data()).not.toMatch(/NaN|Infinity/);
});
