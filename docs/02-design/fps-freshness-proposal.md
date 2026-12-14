# FPS freshness proposal (#55)

TV1 approved the shared `RendererStatus` contract at `83b6795`. TV3's
sign-off on the adapter producer, including stall behavior, is pending.

- `RendererStatus.fpsAgeMs?: number | null` is independent of compute
  `measurementAgeMs`. A monotonic sample timestamp is set after the frame
  render submission returns on the CPU, without waiting for GPU completion.
  The FPS estimator uses animation timestamps to count frame intervals over
  the existing nominal 500 ms window.
- A read of `getStatus()` subtracts the timestamp from `performance.now()`.
  Polling cannot renew a sample. Four nominal reporting windows (2000 ms)
  are the proposed maximum age, inclusive. Pause, reset, count rebuild,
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

## TV4 proposal for stalls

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

TV3 still needs to confirm the producer's stall and lifecycle invalidation
semantics, including count rebuild. The benchmark collector stays independent.

## Verification

`npm run typecheck`, `npm run build`, `npm test`, and controlled-clock cases in
`tests/e2e/ui-live-status.spec.ts`. Adapter tests control the frame clock and
exercise stopped frames, pause, reset, resume, re-init, failed recovery and
dispose. Clocked UI tests exercise fresh-to-stale transition while the
producer still reports running and fresh GPU compute timing.
