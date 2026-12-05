# FPS freshness proposal (#55)

For TV1 and TV3 review. The API name and threshold below need owner acceptance.

- `RendererStatus.fpsAgeMs?: number | null` is independent of compute
  `measurementAgeMs`. A monotonic sample timestamp is set after the frame
  render submission returns on the CPU. The FPS estimator uses the existing
  500 ms cadence and uses the animation timestamps for frame intervals.
- A read of `getStatus()` subtracts the timestamp from `performance.now()`.
  Polling cannot renew a sample. Four nominal reporting windows (2000 ms)
  are the proposed maximum age, inclusive. Pause, reset, count rebuild,
  renderer replacement/recovery and disposal clear the previous sample.
  Resume waits for a new reporting window.
- The runtime projection suppresses absent, invalid and stale metrics. It
  distinguishes stale FPS from a producer with unknown freshness. GPU timing
  and requested/actual backend keep their own semantics. Positive sub-one
  FPS is displayed as `<1 FPS`.
- The Studio sparkline already records `createRendererRuntimeState(...).fps`.
  When the two independent branches are reconciled, stale FPS naturally
  becomes a null gap through that projection.

## Decisions for the owners

1. Keep an optional age in milliseconds, or standardize on a monotonic
   sample timestamp at the compatibility boundary?
2. Is 2000 ms inclusive appropriate for the 500 ms window? After a long
   interval without frames, should the first resumed sample include
   that interval or should the estimator start a new window?
3. Confirm invalidation on count rebuild and the fallback to no live FPS for
   legacy producers. The UI patch leaves the benchmark collector independent.

## Verification

`npm run typecheck`, `npm run build`, `npm test`, and controlled-clock cases in
`tests/e2e/ui-live-status.spec.ts`. Adapter tests control the frame clock and
exercise stopped frames, pause, reset, resume, re-init, failed recovery and
dispose. Clocked UI tests exercise fresh-to-stale transition while the
producer still reports running and fresh GPU compute timing.
