import { expect, test } from 'vitest';
import { FrameRate } from '../../src/simulations/backend/frameRate.ts';

test('polling does not refresh the age of a previously submitted FPS window', () => {
  const rate = new FrameRate();
  rate.recordFrame(100, 105);
  rate.recordFrame(350, 355);
  expect(rate.status(599)).toEqual({ fps: null, fpsAgeMs: null });
  rate.recordFrame(600, 605);
  expect(rate.status(605)).toEqual({ fps: 4, fpsAgeMs: 0 });
  expect(rate.status(2605)).toEqual({ fps: 4, fpsAgeMs: 2000 });
  expect(rate.status(2606)).toEqual({ fps: 4, fpsAgeMs: 2001 });
});

test('a new FPS window must complete after invalidation', () => {
  const rate = new FrameRate();
  rate.recordFrame(0, 5);
  rate.recordFrame(500, 505);
  rate.invalidate();
  expect(rate.status(600)).toEqual({ fps: null, fpsAgeMs: null });
  rate.recordFrame(700, 705);
  rate.recordFrame(1199, 1200);
  expect(rate.status(1200)).toEqual({ fps: null, fpsAgeMs: null });
  rate.recordFrame(1200, 1201);
  expect(rate.status(1201)).toEqual({ fps: 4, fpsAgeMs: 0 });
});

test('controlled stall compares retaining the old FPS window with restarting it', () => {
  const keepWindow = new FrameRate();
  const restartWindow = new FrameRate();
  for (const rate of [keepWindow, restartWindow]) {
    for (const at of [0, 250, 500, 750]) rate.recordFrame(at, at + 5);
    expect(rate.status(3005)).toEqual({ fps: 4, fpsAgeMs: 2500 });
  }

  // Alternative B: expire the old window at the first submission after a long
  // inter-frame gap. Exercise it here without selecting it in the adapter.
  restartWindow.invalidate();
  for (const rate of [keepWindow, restartWindow]) rate.recordFrame(3000, 3005);
  expect(keepWindow.status(3005)).toEqual({ fps: 0.8, fpsAgeMs: 0 });
  expect(restartWindow.status(3005)).toEqual({ fps: null, fpsAgeMs: null });

  for (const rate of [keepWindow, restartWindow]) rate.recordFrame(3250, 3255);
  expect(restartWindow.status(3255)).toEqual({ fps: null, fpsAgeMs: null });
  for (const rate of [keepWindow, restartWindow]) {
    rate.recordFrame(3500, 3505);
    expect(rate.status(3505)).toEqual({ fps: 4, fpsAgeMs: 0 });
  }
});
