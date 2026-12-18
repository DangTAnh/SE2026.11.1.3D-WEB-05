# FPS freshness decision (#55)

TV1 approved the contract and TV3 approved the producer at 1811bf2a713bd310d3682108861eeed9b8c125b4 (#144). Integration with #153 at cd45310ffcc1003a3116696524ee8cbc84f51ec0 retains both pause invalidations. Inside the F01 render block only successful submissions by the current running renderer count. Paused redraws and idle callbacks cannot refresh FPS.

- `RendererStatus.fpsAgeMs?: number | null` is independent of compute
  `measurementAgeMs`. A monotonic sample timestamp is set after the frame
  render submission returns on the CPU, without waiting for GPU completion.
  The FPS estimator uses animation timestamps to count frame intervals over
  the existing nominal 500 ms window.
- A read of `getStatus()` subtracts the timestamp from `performance.now()`.
  Polling cannot renew a sample. Four nominal reporting windows (2000 ms)
  are the maximum age, inclusive. Pause, reset, count rebuild,
  renderer replacement/recovery and disposal clear the previous sample.
  Resume waits for a new reporting window.
- An omitted or `undefined` FPS age means freshness is unknown, and `null`
  means there is no valid sample. The runtime projection hides FPS in both
  cases, as well as when age is invalid or stale. GPU timing
  and requested/actual backend keep their own semantics. Positive sub-one
  FPS is displayed as `<1 FPS`.
- The Studio sparkline already records `createRendererRuntimeState(...).fps`.
  When the two independent branches are reconciled, stale FPS naturally
  becomes a null gap through that projection.

## Approved stall behavior

Keep the current measurement window when frames stall. Sustained low FPS
still needs to produce samples. The 0.4 FPS regression in
`tests/unit/frameRate.test.ts` submits one frame every 2500 ms. The current
estimator publishes a sample on each subsequent submission, while resetting
the estimator after every gap longer than 2000 ms prevents any sample from
being published.

The first sample after a stall can include time spent waiting for frames.
For example, the controlled stall test publishes 0.8 FPS on the first
resumed submission. Sample age starts at publication, even when the window
includes the stall. FPS measures submission cadence over the window rather
than the instantaneous frame rate at the moment rendering resumes. The
2000 ms inclusive freshness limit continues to apply to the published sample.

The benchmark collector stays independent. See [PR #144](https://github.com/DangTAnh/SE2026.11.1.3D-WEB-05/pull/144) for revision-specific integration results and environment limits.

## Verification

`npm run typecheck`, `npm run build`, `npm test`, and controlled-clock cases in
`tests/e2e/ui-live-status.spec.ts`. Adapter tests control the frame clock and
exercise stopped frames, pause, reset, resume, re-init, failed recovery and
dispose. Clocked UI tests exercise fresh-to-stale transition while the
producer still reports running and fresh GPU compute timing.
