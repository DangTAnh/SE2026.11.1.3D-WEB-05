# PROJECT STATUS — 3D-WEB-05

## 18/12/2026 — Issue #137 / TV3 bloom, trails, capabilities and PNG capture (PR #161 update)

- Source: `src/simulations/backend/postProcessing.ts` (TSL `RenderPipeline`:
  scene pass, `bloom`, `afterImage`), `src/simulations/backend/visualEffects.ts`
  (shared range rules, settle frames, preset poses) and `rendererAdapter.ts`
  (`applyVisualEffects`, `setCameraPreset`, capability reporting and PNG capture).
  The shared #160 visual contract is implemented by #162 in this PR.
- Local Windows run on the branch: both typechecks and build PASS; 440
  unit/integration PASS. Full `npm run test:e2e` (headless Chromium, no retries):
  144 PASS / 40 capability SKIP / 2 FAIL. Both failures predate #137: the
  `benchmark-run @evidence` timeout, and mobile `renderer-adapter`, which also
  times out 2/2 on the #153 head without these changes.
- `visual-effects.spec.ts` on real backends (headed Chromium, AMD adapter):
  6/6 PASS on WebGL2 and WebGPU. The spec covers bloom adding light, the direct
  render path when both effects are off, trails leaving and then clearing an
  after-image, and eased presets while paused. Headless runs the 3 WebGL2 cases
  (SwiftShader). WebGL2 compute GPU timing stayed available with bloom and
  trails on (0.25 ms vs 0.31 ms plain); this WebGPU adapter has no timestamp
  query, so `gpuTimeMs` stays `null`.
- Adapter unit coverage verifies live capabilities, PNG frame capture, coalesced
  callers, cancellation, unavailable post-processing, and restarting trail
  settling after OrbitControls ends. E2E decodes adapter PNG captures and checks
  the paused bloom and trails frames contain rendered pixels.
- Review follow-up on the current local tree: `npm run typecheck`,
  `npm run typecheck:tests`, and `npm run build` PASS; `npm test` reports
  467/467 PASS. On the pushed review head, CI's visual-effects trails E2E hit
  the fixture's 30 s idle deadline after pausing at damping 0.98; the same
  adapter needs 36.8 s on local software WebGL2. The trails pause helper now
  allows 60 s for that evidence while keeping the pixel assertions and 90 s
  test deadline. Targeted desktop WebGL2 trails E2E: PASS (36.8 s); WebGPU:
  capability SKIP. Final PR #161 CI at `b1241ff` passes Verify, Load, Analyze,
  and CodeQL: [run 50952468805](https://github.com/DangTAnh/SE2026.11.1.3D-WEB-05/actions/runs/50952468805).
- Hardware WebGPU and mobile/physical-device visuals and performance cost:
  `NOT_RUN`. WebGPU E2E is skipped when Chromium reports no adapter; WebGL2
  SwiftShader is software evidence. Requirements acceptance still needs owner
  review and a human PR approval.

## 22/12/2026 — Issue #170 / TV3 production adapter follow-up (candidate)

- Started from latest `origin/dev@b4c5e04` after #161 merged. Production adapter
  browser fixture exercises real OrbitControls pointer drag while paused with
  trails enabled: camera moves, `renderer.compute()` call count stays
  unchanged, settle completes, and scene redraws stop. Desktop Chromium with
  software WebGL2 PASS (25.9 s).
- Production-adapter E2E verifies decoded paused PNGs after bloom and trails at
  640 × 480 with visible pixels, direct rendering when both effects are off,
  and explicit adapter replacement: a pending old capture is cancelled,
  capabilities describe the replacement, and a fresh visible PNG succeeds.
  Desktop software WebGL2 PASS; visual-effects file: 5 PASS / 5 WebGPU
  capability SKIP. Individual desktop runs: bloom 5.4 s, trails motion/settle
  41.8 s, presets 7.2 s, paused orbit/trails 25.9 s, replacement 3.9 s.
- Adapter unit tests separately inject WebGPU device loss in the mock renderer
  and verify stale-capture cancellation, post-processing disposal, capabilities
  on WebGL2 recovery, and fresh capture (69 focused tests PASS including visual
  effects rules). This is injected-loss lifecycle evidence, not native loss
  proof.
- Runtime environment: Chromium on Windows; `WEBGL_debug_renderer_info` reports
  `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)),
  SwiftShader driver)`. `navigator.gpu.requestAdapter()` returns `null`.
  Production WebGL2 `WEBGL_lose_context` E2E PASS (23.5 s) verifies its terminal
  context-loss behavior; this is separate from injected WebGPU loss in the
  mock adapter test. Native WebGPU is `NOT_RUN`; no hardware-GPU claim is made.
  For #138/#139, native-WebGPU follow-up is reproducibly blocked on this local
  host by the unavailable adapter. Their remaining Studio/UI and aggregation
  work stays outside #170.

## 23/12/2026 — Issue #170 CI follow-up

- Verify at initial #172 head `f2a4c7b` exposed a race in the new orbit test:
  with trails damping 0.95, it observed one scene draw after a 10-frame quiet
  window (expected 282, received 283). OrbitControls inertia may outlast the
  selected trail settle count.
- On `controls.end`, the adapter now reserves a full settle window at the
  shared maximum trail damping (0.98), which covers camera inertia before
  redraw stops. The regression now waits for 30 quiet frames and compares the
  settled trail image with direct rendering of the same camera view.
- Local focused verification: 62 adapter unit tests PASS; paused orbit/trails
  production-adapter E2E PASS on SwiftShader WebGL2 (34.4 s); WebGPU capability
  SKIP. Full Verify on the fix revision is pending.

## 11/12/2026 — Issue #136 / TV2 shared TSL particle material

- Source: [`src/simulations/shared/particleMaterial.ts`](../src/simulations/shared/particleMaterial.ts)
  replaces the adapter's built-in points material with one TSL tree: radial glow,
  live `colorMode` uniform (`solid`/`velocity`/`age`, no recompile) and a
  lifecycle alpha envelope. `rendererAdapter.ts` applies the colour mode through
  `applyVisualEffects`; bloom/trails remain #137 scope.
- Local verification on `feat/136-particle-material` at the final working tree:
  425 unit/integration PASS, both typechecks PASS, production build PASS.
- Real-WebGL2 Chromium (SwiftShader) count-rebuild suite: 7 PASS / 2 WebGPU
  capability SKIP, including the paused 65536-style rebuild and production-UI
  preset import cases. The adapter cases read the rendered attribute back and
  sample canvas pixels, so this is display evidence, not CPU-only proof.
- Mobile `renderer-adapter` + `ui-port` suites: 10/10 PASS when run alone on this
  host. The full `npm run test:e2e` run recorded 136 PASS / 25 capability SKIP
  with one mobile `renderer-adapter` case failing only while tearing down a
  1 FPS software-WebGL2 page (test body reached READY/WebGL2); the same case
  passes in isolation. That is a slow-host teardown artifact, recorded rather
  than hidden, and no timeout or assertion was changed.
- Hardware WebGPU: `NOT_RUN`. This host exposes no WebGPU adapter; the WebGPU
  E2E cases record a capability skip. Physical-GPU acceptance remains open and
  is not implied by the WebGL2 evidence above.
- First PR CI run was cancelled by the 30-minute job limit after the two
  production-UI rebuild cases timed out; a paused-frame probe showed the first
  fragment-stage version cost ~25% extra per frame at 65536 particles on software
  WebGL2 (`1.18–1.27 s` vs `0.90–0.97 s` baseline). `4d0d641` resolves shade and
  lifecycle alpha once per instance as vertex-stage varyings, restoring baseline
  frame time and the `1.6m`/`1.8m` rebuild cases without changing any test. CI
  [`48972162584`](https://github.com/DangTAnh/SE2026.11.1.3D-WEB-05/actions/runs/48972162584)
  at `4d0d641` passes: typechecks, 425 unit/integration tests, E2E and build.
  WebGPU hardware remains `NOT_RUN`; merge still needs a human approval.
## 03/12/2026 — Release checkpoint after #70 (`dev` → `main`)

- PR #70 merged on 27/11/2026. The deployed SHA is
  `ff98d63f7f586ee4f3737b6bd6010471eff8233c`, which is both the merge commit
  and the current `main` head.
- [Deploy run 46054228420](https://github.com/DangTAnh/SE2026.11.1.3D-WEB-05/actions/runs/46054228420)
  at `ff98d63` succeeded; its build job runs the full `npm run verify` before
  publishing. The push-triggered
  [CI run 46054228460](https://github.com/DangTAnh/SE2026.11.1.3D-WEB-05/actions/runs/46054228460)
  at the same SHA was cancelled, and
  [CodeQL 46054228988](https://github.com/DangTAnh/SE2026.11.1.3D-WEB-05/actions/runs/46054228988)
  passed.
- Live URL <https://dangtanh.github.io/SE2026.11.1.3D-WEB-05/> responds HTTP 200
  and serves the "GPU Particle Lab · UI Prototype" document from the Pages
  project path.
- NOT_RUN, not a pass: interactive desktop/mobile smoke against the live URL
  (canvas render, actual backend label, preset round-trip, pause/reset, console
  output). No interactive browser session was executed for this checkpoint; the
  CI E2E suite runs against a local dev server, not the deployed URL.
- #65 issue templates are visible on the default branch:
  `.github/ISSUE_TEMPLATE/{bug.md,decision.md,task.md,config.yml}`.
- Tag `v1.0.0` is applied at `ff98d63`; it is the only tag on the remote.

## 25/11/2026 — Release review follow-up after #114/#115

- Normally merge `dev@2b306ad` into the published Issue #59 documentation branch
  for PR #113; preserve its history and the dated checkpoints below.
- #114 / Issue #103 is merged: count rebuild releases old compute kernels before
  constructing replacements; real-WebGL2 regressions cover the paused lifecycle.
  #115 / Issue #97 is merged: effective compute-config changes invalidate cached
  and in-flight GPU timings. Both Issues were closed after their deliveries.
- Integrated-dev CI [44974013524](https://github.com/DangTAnh/SE2026.11.1.3D-WEB-05/actions/runs/44974013524)
  at exactly `2b306ad`: 416 unit/integration PASS, 137 E2E PASS /25 capability
  SKIP, 6 load PASS; both typechecks, build, Analyze and CodeQL PASS. These are
  published integration results, not a claim that this docs follow-up has already
  passed final-head CI or physical-GPU acceptance.
- Withdraw the 20/11 TV5 interpretation of benchmark order below. Keep the
  proposed MVP criterion unchanged: the October fixed-order artifacts alone do
  not demonstrate alternate-order acceptance. New both-order evidence is
  recorded separately below for owner review; no waiver is claimed.
- New [headed hardware evidence](04-testing/release-hardware-evidence-2026-11-25.md)
  at runtime-equivalent d22de97 records both backend orders on AMD Radeon:
  400 actual samples, identical default-v2 workload/hash and protocol, no speed
  advantage claim. This supplies new order evidence for acceptance-owner review.
- Initial headed GPU checks:5 PASS /9 console404 FAIL. The missing favicon is
  isolated as #116/#117; its asset-only working tree passes the unchanged headed
  suites14/14, including both actual backends, parity and query-error recovery.
  This result depends on that companion fix; it is not a pass claim for a release
  tree that still lacks the icon. No test assertion, timeout or retry was weakened.
- Final #117 head004f7a9 also declares the icon relative to the Pages project
  path: local production-subpath delivery returns200 without console errors;
  the unchanged14 headed GPU tests pass again in23.9s. The earlier icon-only
  run and subpath404 are retained, not presented as the final result.
- Fresh dependency audit on the resolved integration tree: production dependency
  tree 0 known advisories; full tree 1 moderate (`vite`). Historical counts remain
  dated; a clean dependency snapshot is not an application security guarantee.
- #70 remains open pending current-head verification, acceptance and independent
  human release approval. Deployment, live-URL smoke and agreed tag remain later
  gates. #55/#56 are post-MVP; #84 remains deferred, not an Undo delivery.

## 20/11/2026 — Release evidence clarifications (#70 review follow-up)

- TV5 documentation follow-up, no runtime change: collector evidence wording now
  separates ordinary metric updates (next cadence) from pause/loss/replacement
  (immediate post-digest re-check, observer notified, sample dropped).
- Benchmark order recorded as an explicit TV5 decision: single-order artifacts
  stay labelled as such; a counterbalanced run is required only before any
  faster-backend claim, which MVP acceptance does not ask for.
- Dependency audit triage added: `npm audit --omit=dev` reports 0
  vulnerabilities at `dev@cbce7c4`; the single moderate finding is the dev-only
  `vite` advisory, not shipped in `dist`.
- Still open for the release: #103 (P1, TV3) and #97 (P2, TV3) remain
  reproducible on this head and are not fixed by these notes.

## 18/11/2026 — Issue #85 / VT-123 reviewer role delivered

- PR #87 merged `feat/85-reviewer-concurrency` into `dev` (merge `2e57780`,
  reviewed head `62eccce`); Issue #85 was closed as delivered after the
  acceptance re-check. The 14/11 integration checkpoint below is preserved as
  history, including its then-current "#85 stays open" state.
- `src/presets/review.ts` is the in-process editor/reviewer domain contract:
  immutable revisions, version + full-document content-hash compare-and-swap,
  and review actions that change only status/review metadata. Caller-supplied
  roles are not authentication; CAS and state are in-process; no UI, API or
  durable persistence is claimed.
- On `dev@cbce7c4`: 17/17 review unit tests, `npm test` 397/397 across 33 files,
  both typechecks and the 209-module build PASS, VT-123 load 40 tasks with
  p95 1002.04 ms (limit 1500 ms, final version 40). E2E was not rerun in that
  re-check; PR/CI recorded 76 PASS / 12 expected capability SKIP.
- [Requirements, design, strategy and traceability](04-testing/reviewer-concurrency-test-strategy-2026-11-06.md)
  and [PR #87 integration checkpoint](04-testing/reviewer-concurrency-integration-2026-11-14.md).
  No release, deployment or tag claim.

## 16/11/2026 — Issue #99 collector config/status identity fix

- Baseline `dev@2818add`. `PerformanceCollector.#capture` hashed the config,
  awaited the digest, then read the port status, so a config change during
  hashing paired workload A's `configHash` with workload B's metrics.
- Root-cause fix in `src/perf/collector.ts`: config and status are captured in
  one synchronous step; the status is re-read after the digest so a paused,
  lost or replaced backend reaches `onStatus` (the #82/#83 path) and the capture
  is not emitted; a capture whose effective config changes before the digest
  resolves — including from an `onStatus` callback — is discarded. Observer
  ordering, paused skipping, non-overlapping captures and the INV-1 GPU-timing
  null rule are unchanged.
- TV3 review follow-up: an earlier revision read the status only before the
  digest and silently dropped backend loss during hashing; the re-read keeps
  benchmark terminal-loss/replacement rejection intact.
- New deterministic regressions use a deferred digest: workload change during
  hashing, change from `onStatus`, status/identity pairing, digest failure
  recovery, stop-during-digest, and benchmark loss/replacement while the final
  digest is pending (both fail without the re-read). 39 collector/benchmark
  tests PASS; full suite 397/397 across 33 files; both typechecks and build PASS.
- [Root cause, policy, review follow-up and evidence](04-testing/collector-config-identity-2026-11-16.md).
  Controlled-port/timer evidence only; no GPU or physical-device claim. Distinct
  from #97 (stale GPU timestamps on config change), which stays open.

## 14/11/2026 — Issue #102 preview routing candidate

- Independent `fix/102-preview-pointer-routing` from dev@3d1c4f6. Decorative
  upper/lower/crosshair wrappers pass pointer events through; only actual
  playback buttons restore pointer hit targets. No adapter/kernel changes.
- Real Three camera/OrbitControls with fake-port UI shell: 13 PASS /1 desktop
  touch SKIP. Full relevant UI/camera/backend suite: 69 PASS /1 SKIP, retries0;
  mobile touch, outside-canvas scroll and keyboard/button isolation PASS.
- G0, test typecheck, 336 unit/integration tests and diff check PASS. Local
  installed-Chrome override and physical-device limits are recorded in
  [evidence](04-testing/preview-pointer-routing-2026-11-14.md); standard CI in PR.
  TV3/TV5 and independent human acceptance pending; no merge/release/#103 fix.

## 14/11/2026 — Issue #101 slider focus candidate

- Independent `fix/101-range-focus` from dev@3d1c4f6. A scoped focus-visible
  rule restores the existing focus token above the range reset specificity.
- Real Tab, focus geometry/viewport images, mouse modality, Arrow/Home/End,
  exported config/renderer calls and disabled state: 8 PASS across both projects
  at 1440/320/390/500px. Existing UI: 34 PASS; earlier crop-test failures are
  preserved in [evidence](04-testing/range-focus-2026-11-14.md).
- G0/test typecheck, 336 unit/integration tests and diff check PASS. Local
  installed Chrome override documented; standard-config CI tracked in Draft PR.
  TV5/human acceptance pending; no merge/release or renderer/schema changes.

## 14/11/2026 — Issue #98 import intent candidate

- Baseline dev@3d1c4f6; isolated `fix/98-stale-preset-import` branch.
- Import generation prevents older reads from replacing newer selections,
  defaults or deliberate config edits. Input cleanup is synchronous; disposal
  suppresses late apply/name/toast effects. Schema/renderer contracts unchanged.
- Two race assertions RED before patch; new desktop/mobile regressions 32 PASS.
  Both typechecks, 336 unit/integration tests and build PASS. Full equivalent
  installed-Chrome run: 114 PASS /6 SKIP /0 FAIL, retries=0. Bundled Chromium
  local download timed out; standard-config CI is tracked in the Draft PR.
- [Semantics, reproduction, evidence and limitations](04-testing/preset-import-intent-2026-11-14.md).
  TV1/TV5 and independent human acceptance pending. No merge, Issue closure,
  release/deploy/tag or #103 change.

## 14/11/2026 — Issue #96 GPU parity parameter coverage candidate

- Baseline `dev@3d1c4f6` (Issue named `e55405d`; `dev` moved after #92).
  Branch `test/96-kernel-parameter-parity`; no physics, kernel or attribute
  layout change.
- Parity fixture now exposes validated `attractorRadius`/`attractorDamping`
  (`0.5–50`/`0.8–1`) and `speed` (`0.1–3`), sets the GPU radius/damping
  uniforms, and applies `clamp(rawDt, 0, 0.05) * speed` exactly once on GPU and
  CPU. Artifacts retain every effective input plus `effectiveDelta`.
- CPU control runs prove damping outside radius 6/0.5 changes the state
  (`0.3488`) while inside radius 6/50 it is bit-identical (`0`). Matrix covers
  speed `0.1`/`3` including speed-3 respawn/age and a clamped `dt = 0.1`, radius
  `0.5`/`50`, damping `0.8`/`1`, and keeps the zero-delta no-op.
- Targeted desktop Chromium: 15/15 WebGL2 parity PASS, 3/3 corrupt readbacks
  rejected, 8/8 invalid parameters rejected, 2/2 WebGPU SKIP (no adapter).
  Typechecks, 340/340 units and build PASS. WebGPU, physical-GPU execution and
  performance remain NOT_RUN; software WebGL2 is not hardware acceptance.
- [Matrix, deltas, environment and limits](04-testing/gpu-kernel-parity-2026-11-14.md).
  Candidate into `dev`; TV3/TV5 review and a human approval are still required.

## 14/11/2026 — Issue #93 / PR #94 iterator review follow-up

- TV4 P2 reproduced on088bd26: input iterator can expand/omit checked positions
  or throw during snapshot. RED019c9f5:3 FAIL/24 PASS; GREEN3741157 snapshots
  the checked length and numeric indices, preserving holes and100-record bound.
- New27 targeted/363 full-suite tests PASS; source/test types and209-module
  build PASS. Coverage100% lines/statements/functions,95% branches(19/20).
- New normal-HTTP E2E76 PASS/12 SKIP,9.8min,retries0; separate120-task load
  confirmation0errors,p95=69.0736ms <=3500ms. Earlier runs below stay historical.
- README/PR evidence reconciled with completed T18 and actual re-review status;
  no independent human approval claimed. Original confirmed local PDF at088bd26
  is preserved, not relabelled as this revision. Owner re-review/CI remain gates.
- Scope stays module+harness, no schema/hash/UI/renderer change. Hardware WebGPU/
  timestamp freshness and physical-GPU parity NOT_RUN; no merge/deploy/tag.

## 14/11/2026 — VT-124 / Issue #93 bulk-import candidate

- Branch `feat/93-bulk-preset-import`, baseline `dev@e55405d`; one assignee.
  Human approved module + harness, no UI, and corrected the single-file-handler
  assumption using `controlBindings.ts:152` before implementation.
- Strict existing v2 parser per independent JSON text; invalid records retain
  accepted documents before/after; indexed exhaustive outcomes, isolated runs.
  No schema/hash/UI/renderer/persistence or runtime dependency change.
- RED `296a797`:23 tests FAIL on explicit stub; GREEN `afb31fc`:23 PASS.
  Review adds aggregate-byte oracle `2640b65`:24 targeted/360 full-suite PASS,
  both typechecks/build PASS. Normal HTTP E2E76 PASS/12 SKIP,retries0; first
  sandbox server-start interruption kept separately as INCOMPLETE.
- Local-only boolean mutant `5bb5192`:19 FAIL/5 PASS; restored feature24 PASS.
  Module coverage100% lines/statements/functions,95% branches; three shuffle
  seeds pass. Five120-task rounds,0errors,p95 61.6537..82.1818ms <=3500ms.
  One process/promises, not real-user HTTP/DB capacity or GPU proof.
- [Scope, traceability, commands and evidence](04-testing/vt124/README.md).
  Candidate only; owner/human review pending. Hardware WebGPU/timestamp
  freshness and physical-GPU parity NOT_RUN; no merge/deploy/tag.

## 14/11/2026 — PR #87 integration with current dev

- Normally merge dev@e55405d into the published Issue #85 branch; preserve
  history. Resolve package/lockfile/test-config conflicts by retaining the dev
  lockfile and all load configurations. No production workflow changes.
- Full local verify PASS: 353 tests /31 files, 76 E2E PASS /12 capability SKIP
  in 6.3 minutes, no actual retry/flaky entries, both typechecks and build PASS.
  All three current load suites pass; no real-user capacity or GPU claim.
- [Integration evidence and limits](04-testing/reviewer-concurrency-integration-2026-11-14.md).
  Remote CI and independent human review remain required; #85 stays open.
  The unmerged #92 test fix and #70 release/deployment gates remain separate.

## 07/11/2026 — VT-120 / Issue #88 retry-persistence candidate

- Baseline dev@f00271e; isolated issue branch. Canonical full-document operation
  identity, coalesced retries, matching receipt before success, finite attempts.
- No real service/persistence/auth/UI added: atomic dedupe is a required port
  contract demonstrated by a test-only ledger, not a durable exactly-once claim.
- Test-first RED e626654 -> GREEN 184cdd2. Success-on-failed-write mutant is on
  separate local-only e1142f8, NOT submission ancestry; T04/T13 kill it.
- Reviewed tests: 297 repository tests PASS, selected module coverage 100%.
  Three shuffled/reseeded 25-test runs PASS. Five 80-task load rounds PASS,
  common-start queue/retry-inclusive p95 20.9024..48.1686ms under simulated
  1ms service I/O. Earlier per-task-start rounds are retained as historical.
- Completed full verify exit0: both typechecks, 297 units, 76 E2E PASS/12
  capability SKIP (6.7min, no actual retry/flaky) and build PASS. An earlier
  interrupted/incomplete session is retained separately, not labelled PASS.
  Full browser verify preceded final load-clock tightening; final G0/unit/five
  load runs reverify the follow-up without product-code changes.
- 09/11/2026 review follow-up: runtime `typeof` key guard plus T06b; non-string
  operation keys are rejected before any port call. Current head: 298/298
  repository tests, source/test typechecks and build PASS.
- [Scope, commands, evidence and limits](04-testing/VT120-README.md).
  Owner/human review required before merge; no deployment/release claim.

## 04/11/2026 — Issue #82 benchmark backend-loss fix candidate

- PR #70 change request reproduced on dev@8f7c3ee: stopped/unavailable backend
  leaves benchmark pending. Two regressions FAIL before the fix and PASS after.
- Optional collector status observation lets the benchmark reject unavailable
  or replaced backends before paused snapshots are skipped. Sampling timers are
  disposed; caller-owned adapter cleanup runs. Available pause/resume remains.
- Both typechecks/build and 270 tests PASS; production WebGL2 context-loss smoke
  2/2 desktop/mobile PASS, retries=0. Full local E2E/new measurements NOT_RUN.
- [Evidence and limits](04-testing/benchmark-backend-loss-2026-11-04.md).
  This is a candidate into dev; #70 still needs integration, final CI/re-review
  and independent release approval. No deployment, tag or release acceptance.

## 31/10/2026 — Issue #79 cached GPU timestamp fix candidate

- Branch `fix/79-cached-gpu-timestamps` starts from merged #78 at
  `dev@24c4d968392c84abd2046918aa8e1d45d832381c`. No published history rewritten.
- Pinned Three can return cached timing on errors/disjoint queries, including
  WebGL2 with advanced frame ids. Invalidate its internal cache before resolving
  and require the submitted compute frame; only fresh finite-positive results
  can reach adapter status. Null/unavailable semantics and generation guards stay.
- Two adapter regressions FAIL on the old code and PASS after the fix. New tests
  exercise actual pinned WebGPU error fallback and WebGL2 disjoint/read failures,
  repeated equal valid durations, pending/older queries and invalid results.
  Both typechecks and 265 unit/contract/integration tests PASS.
- Headed Chromium readback-error/recovery smoke: 2/2 PASS, retries=0, 9.3s;
  actual WebGPU and WebGL2 first report timing, then unavailable under injected
  read errors, then recover timing while the same backend continues running.
  These are real query pools with injected errors, not physical GPU failures.
- `CI=1 npm run verify` PASS: both typechecks, 265 tests /24 files, 76 E2E PASS
  /12 expected SKIP in 6.1 minutes, no actual retries/flaky cases, and build PASS
  (209 modules, existing chunk advisory). Four added skips reflect unavailable
  headless timestamp support; both new cases PASS on the headed hardware run.
  [Reproduction and limits](04-testing/cached-gpu-timestamps-2026-10-31.md).
  Exact pushed head/remote CI are recorded in the Issue #79 PR. Keep
  release #70 Draft until the fix is merged, final-head checks pass and release
  review is accepted. No schema/hash/physics/#55/#56 change or dependency upgrade.

## 31/10/2026 — PR #78 integration with preset v2

- Normally merge `dev@2389f0f550b33899801e1ab07c6312baea0c9faf` into
  `feat/58-first-benchmark-run` after #76 and #68 merged. Preserve every #58,
  #16, #53 and #54 checkpoint below; the only textual conflict was this file.
- The report now reads `config.simulation.particleCount`; its regression expects
  the v2 default 65536. Retain full validated config pinning, result snapshots,
  `blockedBackends: []` fixtures and all blocked/measured outcome regressions.
- `npm ci` and `CI=1 npm run verify` PASS at `d6ee6e3`: both typechecks,
  252 unit/contract/integration tests, 76 desktop/mobile E2E PASS /8 expected
  SKIP in 6.1 minutes, no retries/flaky cases, and 208-module build. Existing
  chunk advisory and inherited moderate Vite advisory remain; no upgrade.
- New [headed default-v2 artifact](06-benchmark/2026-10-31-amd-radeon-chromium-v2.md)
  is unchanged runner output at `d6ee6e3`, Chromium 156 /AMD Radeon, 65536
  particles, hash `0f917cd0...`: 100 samples per actual backend, both FPS medians
  59.9161. Adapter-reported GPU timing medians are 0.13916 ms (WebGL2) and
  0.131072 ms (WebGPU). Fixed backend order and near-60 FPS establish no advantage;
  positive timing does not prove freshness under timestamp resolution errors.
- The [headless v2 artifact](06-benchmark/2026-10-31-swiftshader-chromium-v2.md)
  uses the same source/config: SwiftShader WebGL2, 100 samples, median 1.5790 FPS,
  GPU timing unavailable, WebGPU explicitly n/a because no adapter was returned.
  Both evidence tests PASS with retries=0. The committed 28/10 and 29/10 artifacts
  remain historical v1/20000 sessions; no old numbers or labels were rewritten.
  [Verification and reproduction](04-testing/benchmark-v2-integration-2026-10-31.md).
- The inherited #62 cached-timestamp freshness finding remains a separate
  TV1/TV3 follow-up. No adapter, kernel, schema, hash, #55 or #56 changes here.
  Owner re-review and independent human approval are required before PR merge.

## 29/10/2026 — PR #76 final review follow-up

- Retain TV1-approved active-workload hash option A and golden vectors.
  Architecture §5.1 now explicitly documents rendering/camera collisions and
  full-preset benchmark fairness. Collection rejects observed full-config changes
  even when the hash stays equal; result config is a validated isolated snapshot.
- Reviewed head 7a6992a already has strength 0.2–4 and precision 0.001; schema
  is unchanged. New direct-parser regression and desktop/mobile UI rejection of
  strength 50 demonstrate matching validation and preserved controls/state.
- Final sequential local checks on follow-up source/test/config: npm ci,
  both typechecks, 241 tests /22 files, explicit E2E retries=0 (76 PASS /8 SKIP,
  8.7min, axe PASS), and 208-module build PASS. No retry/flaky in that run.
  Earlier interrupted/concurrent runs and actual failures remain in
  [review evidence](04-testing/preset-v2-review-2026-10-29.md).
- Proposed integration order #76 then #78; later integration must reconcile
  nested particleCount/default 65536, blockedBackends fixtures, benchmark guard
  and all status checkpoints. [Plan posted on #78](https://github.com/DangTAnh/SE2026.11.1.3D-WEB-05/pull/78#discussion_r4414554026).
  No TV5 branch edits or transitive unmerged contract dependency.
- Exact final SHA/remote CI, owner re-review requests and actual Draft/Ready
  state are tracked on [PR #76](https://github.com/DangTAnh/SE2026.11.1.3D-WEB-05/pull/76).
  Human owner approval remains required; AI review is supplementary. #55/#56
  stay post-MVP, #14 is not reopened. Physical WebGPU/parity/timestamp freshness
  and v2-default benchmark acceptance remain NOT_RUN. No merge/auto-merge,
  release/deploy/tag, settings change or Issue closure.

## 28/10/2026 — dev `1427691`: #58 benchmark evidence on top of merged #62

- This branch normally merges `dev@1427691` (PR #62 merged). The #53 checkpoint
  below is retained as history; benchmark evidence remains scoped to #58.

## 28/10/2026 — dev `7fc03c9`: #18 benchmark runner merged and two-backend benchmark recorded (#58)

- PR #64 merged into dev at `7fc03c9`. It implements the TV5 two-backend
  benchmark runner (`src/perf/benchmark.ts`), `BENCHMARK_PROTOCOL` (3000 ms warm-up,
  100 ms cadence, 100 samples, 10 s, median), environment validation, same-origin
  probe and the browser matrix.
- First recorded run (#58): headed Chromium 156 on Windows 11 (probe
  `Windows_NT 10.0.26300`) / AMD Radeon(TM) Graphics (WebGPU adapter `amd`/`rdna-2`),
  same host for both backends, with the
  fixed protocol and `DEFAULT_CONFIG` (`2a8003e2...`). Artifact:
  `docs/06-benchmark/2026-10-28-amd-radeon-chromium.md`.
- 100 samples per backend: WebGL2 median 59.92 FPS and WebGPU median 59.90 FPS,
  both refresh-bound at the host's ~59.9 Hz display cadence; GPU timing was
  unavailable on both. This is a real two-backend execution, not a performance
  advantage claim.
- A headless Chromium session on the same host renders WebGL2 through SwiftShader
  and exposes no WebGPU adapter; that 100-sample session (median 2.55 FPS, re-run
  at `07f217d`, runner output promoted unchanged) is kept as software-rendered
  evidence in `docs/06-benchmark/2026-10-29-swiftshader-chromium.md`.
  Physical-GPU parity and a performance advantage remain NOT_RUN/unverified.
  No numbers were fabricated.
## 29/10/2026 — PR #76 TV5 review revision

- Bound only production context-loss at 90s total /60s readiness, retaining
  65536 default, 10s loss assertion and all capability/assertion checks.
  Targeted repeats: 3/3 PASS, retries=0. Restore standard npm dev webServer.
- Refresh UI interaction design to nested v2 and merged #62; explicitly mark
  old flat v1/Canvas2D as Historical / Superseded. Runtime source is unchanged.
- Explicit retries=0 full run exposed mobile live-status protocol-handle failure:
  75 PASS /8 SKIP /1 FAIL. Unchanged targeted repeats: 2 PASS /1 60s timeout.
  Narrow follow-up uses 90s/60s budget and in-page capability probe; changed
  targeted repeats 3/3 PASS, retries=0. Preserve failed evidence, not just passes.
- G0 and 235 tests PASS after follow-up. Final local verify was interrupted
  after unchanged production backend-reinit exceeded its existing 90s budget;
  no final clean local full-suite claim. Earlier full verify 76/8 PASS is for
  preceding test content. See [triage evidence](04-testing/preset-v2-review-2026-10-29.md).
- Exact-head CI and final run outcomes are recorded on PR #76. Keep Draft;
  stability/TV1/TV2/TV3/TV5 re-review and independent human approval remain gates.
  No #55/#56, schema/default/range/hash, source lifecycle or settings change.
  Physical WebGPU/parity/timestamp freshness and fair v2 benchmark NOT_RUN.
## 29/10/2026 — PR #76 integration of merged #62

- Normally merge `dev@142769176cdb081dac2cf5f87419e55ac6fa726c` into
  `feat/16-preset-v2` from `ba19646ed7615dc8b96bf85ef5f83bd8a92172b5`.
  Preserve published history, nested schema v2 and all #62 freshness behavior.
- Resolve three conflicts: adapter imports retain v2 cloneConfig/OrbitControls
  plus MAX_GPU_MEASUREMENT_AGE_MS; adapter test harness retains scene/camera
  capture plus deferred timestamp controls; status keeps every checkpoint from
  both branches. No shared kernel/formula, schema/default/range/hash change.
- Session pending status reports null age/timing/FPS. Adapter age is GPU-only,
  from compute submission, with lifecycle/generation guards; stale GPU timing
  becomes unavailable/null while valid FPS remains. Collector/runtime-state
  source and freshness regressions match merged dev exactly. #55/#56 excluded.
- Fresh local npm ci PASS (0 vulnerabilities), source/test typechecks PASS,
  235 unit/contract/integration tests /22 files PASS, production build PASS.
  Full local CI=1 verify PASS: 76 desktop/mobile E2E PASS /8 expected SKIP,
  one worker, 8.6 minutes, no retries/flaky cases. Exact resulting SHA and
  remote CI results are recorded on PR #76.
  Old fe853f1/ba19646 evidence below is historical, not proof of this merge.
- Initial restricted npm ci was interrupted; premature commands lacked tsc/vitest.
  After install, restricted unit execution had 17 suite-load ENOENT errors and
  51 tests passed (no assertion failures); execution outside that restriction
  passed 235/235. An earlier verify session disconnected before E2E completion
  and is incomplete evidence; the final full run is recorded separately.
- Keep Draft pending final checks, current-head TV1/TV2/TV3/TV5 owner review and
  independent human approval. Prior TV1/TV3 approvals are DISMISSED. Software
  Chromium/SwiftShader, fake clocks and test doubles are not physical GPU proof.
  No release/deploy/tag or #55/#56 implementation is included.

## 28/10/2026 — PR #76 local synchronization with dev@4fdf67ac

- Original remote head is `fe853f1`; locally merge `dev@4fdf67ac` normally,
  preserving #64 benchmark runner/contracts, #77 single-worker Playwright and
  #72 CODEOWNERS/issue workflow. No rebase or force-push.
- Only explicit conflict: two readiness polls in `tests/e2e/ui-port.spec.ts`.
  Keep the v2 60s readiness / 90s overall budgets already verified for 65536
  particles; all capability/actual-backend assertions remain unchanged.
- Automatic merges retain v2 README wording, direct Node Vite startup, workers:1,
  all strict benchmark environment checks and the full nested-config regression.
  Add a benchmark-runner integration regression for validated v2 configs with
  counts 65536/500000, both mode groups, appearance and camera in the report.
- Runtime nested preset/schema/hash/adapter/session/UI implementation is unchanged;
  #55/#56 and unmerged #62 source are excluded. No shared contract change is made.
- Source/test typechecks and 222 unit/contract/integration tests pass locally.
  Full verification is rerun on the local merge commit; exact SHA/results are
  recorded in the local handoff report. Old remote CI is not proof of this merge.
- Local only: user permission is required before push. Keep Draft; do not merge
  PR, release or close Issue. TV2/TV5 still owe implementation review; TV1/TV3
  approvals refer to the old remote head and require consideration of this sync.

## 27/10/2026 — PR #76 synchronized with dev@fd3f1de

- Normally merge `dev@fd3f1defd648d5cad8fb464be053f64391a83e47`
  into candidate `feat/16-preset-v2` from `70ba103`. Preserve both the nested
  schema/preset/hash/session implementation and the merged #71/#61 documentation.
  Earlier checkpoints, including #54, remain historical reports.
- Runtime source/schema/tests are unchanged by this synchronization. The README
  now identifies preset v2 as this branch's candidate rather than describing the
  dev v1 parser as its current runtime. No #62/#55/#56 source is imported.
- Final-head commands, counts, retries and CI are recorded in
  [PR #76](https://github.com/DangTAnh/SE2026.11.1.3D-WEB-05/pull/76).
  Earlier 210-test/browser reports below are prior-run evidence.
- Hardware WebGPU and physical-GPU parity/timestamp freshness remain **NOT_RUN**.
  Three consumer tests, synthetic loss and SwiftShader do not prove hardware
  acceptance. TV3 review is scoped to its mapping/lifecycle boundary; TV1, TV2,
  TV5 and independent human approval are separate gates. Keep Draft until met.

## Historical checkpoint — 27/10/2026 — Issue #16 nested preset v2 implementation candidate

- Branch `feat/16-preset-v2` starts from `dev@38a1d057`. Runtime schema, nested
  config, full preset envelope/name, active-workload hash, all renderer fields
  and existing UI bindings migrate together. No #55/#56 implementation.
- Source/test typechecks, 210 unit/contract/integration tests and production build
  pass locally. Browser and exact-head CI evidence are recorded on the PR before
  readiness; this source checkpoint does not claim human acceptance.
- [Implementation/verification handoff](04-testing/preset-v2-2026-10-27.md) records
  API/reset/name policy, mapping, software-rendering test limits and owner gates.
- TV1/TV2/TV3/TV5 review remains required. No merge/release/deploy/Issue closure.

## 28/10/2026 — Issue #53 synchronized after PR #69

- Normally merge `dev@db8231568a700918ac42c6efa9beb3b20aab6831`
  into `fix/53-measurement-age` from `3451aec`. Git applied the merge cleanly;
  no textual conflict required resolution. Preserve #69 CI hardening and its
  exact lockfile alongside all #53 source and regression tests, unchanged.
- GPU-only age remains measured from compute submission including readback:
  2,000 ms threshold, 10-frame query cadence, lifecycle/generation invalidation,
  stale GPU timing unavailable/null while valid FPS is retained, and null age
  for pending sessions. Preserve #61 recovery; independent FPS freshness is #55.
- Full head/base, actual per-command verification and current CI are recorded in
  [PR #62](https://github.com/DangTAnh/SE2026.11.1.3D-WEB-05/pull/62).
  Historical parallel E2E failures are separate from the one-worker default.
- All six inline review threads are resolved. Historical TV1 contract approvals
  were dismissed after later pushes; current-head owner re-review, TV5 collector
  confirmation and independent human approval remain required. GitHub was Ready
  at this inspection; this update does not change Draft/Ready or approve/merge.
- Keep every historical checkpoint below, including the superseded #54 candidate.
  Hardware WebGPU recovery, physical GPU parity/timestamp freshness and fair
  benchmark acceptance remain **NOT_RUN**; software/test doubles are not proof.

## Historical checkpoint — 28/10/2026 — Issue #53 synchronized with dev@4fdf67a

- Normally merge `dev@4fdf67ac6e6913e5f45215faf9e025626f220a29`
  into `fix/53-measurement-age` from `1d0cabd`. Preserve merged #71
  reconciliation/history, #64 benchmark runner, #57 deterministic E2E settings
  and #46 repository standards. The conflict was in this checkpoint file only.
- Keep Issue #53 source/tests unchanged: GPU-only age from compute submission,
  2,000 ms threshold, 10-frame cadence, lifecycle invalidation, valid FPS retained
  when GPU timing is stale, unavailable/null GPU timing, and null pending-session
  age. Preserve #61 recovery and late lost-renderer timestamp guards. #55 stays
  separate; no preset-v2 branch or second simulation pipeline is imported.
- TV1's contract-only approval at `1d0cabd` is historical review evidence, not
  approval of this new integration. TV5 collector review, downstream dependencies
  and independent approval remain gates. Keep Draft; no approval/PR merge here.
- Actual per-command outcomes, new full head/base and CI state are recorded in
  [PR #62](https://github.com/DangTAnh/SE2026.11.1.3D-WEB-05/pull/62).
  E2E now follows dev's one-worker default; the old parallel 12-failure report
  remains separate history, not a result for this configuration.
- All earlier checkpoints, including #54, are preserved below. Hardware WebGPU,
  physical GPU timestamp freshness/parity and fair measured benchmark remain
  **NOT_RUN**. Software/test-double evidence does not establish hardware acceptance.

## Historical checkpoint — 27/10/2026 — PR #62 integrates runtime recovery from dev@38a1d05

- Branch `fix/53-measurement-age` merges
  `dev@38a1d05740f20d886b177196b3a1852b1c2ae5fd` normally into the
  previous `88d4bb1` head. PR #61 / Issue #52 recovery is now merged in dev.
  All earlier checkpoints, including the superseded #54 candidate, are retained
  below as historical reports; their counts are not current-head evidence.
- Keep WebGPU runtime-loss recovery with one WebGL2 attempt, fresh canvas
  replacement, owner-scoped surface adoption/disposal and generation guards.
  Session start/pause intent survives recovery and a later backend Apply.
- Keep Issue #53 GPU-only age from compute submission (including readback),
  2,000 ms threshold, 10-frame cadence and lifecycle timing invalidation.
  Pending session age is null; the collector skips paused samples but retains
  valid FPS with unavailable/null GPU timing when only GPU age is stale.
  Independent FPS freshness remains #55.
- Both regression sets are retained. An integration regression also checks that
  a timestamp resolving from the lost renderer cannot publish into or unlock
  the recovered renderer's pending query.
- Current-head verification commands/results are recorded with full base/head
  SHAs in [PR #62](https://github.com/DangTAnh/SE2026.11.1.3D-WEB-05/pull/62).
  The earlier default-parallel E2E run's 12 timeout/polling failures remain
  separate from serial verification; they are not claimed fixed without a rerun.
- Hardware WebGPU recovery and physical GPU timestamp freshness: **NOT_RUN**.
  Software WebGL2, synthetic context loss and fake ports do not prove hardware
  acceptance. Keep Draft pending TV1's measurementAgeMs contract decision,
  TV5's collector confirmation and independent human approval. No PR merge.

## Historical checkpoint — 27/10/2026 — Issue #53 PR #62 review follow-up

- Latest fetched base: `dev@09723af8055df0a76d983959e7d0818cf6091450`.
  Reviewed head `b9bf795f42cf05df4e869c1a9ee65bfa6bf02a82` already
  merges that base normally. Test revision
  `d2ef6866ef6580941dae9a5e8ba4e6ae084287fc` adds the collector regression;
  this checkpoint is its documentation-only follow-up on the same PR branch.
- The new fake-port case reports available GPU timing at age 2,001 ms with
  `gpuTimeMs: 3`: the collector retains FPS 60 and emits
  `gpuTimingAvailable: false` / `gpuTimeMs: null`.
- GPU-only age still starts at compute submission, includes readback delay,
  and expires after 2,000 ms. Cadence stays one query per 10 compute frames;
  5 FPS reaches the window before readback delay, and slower frames/delays may
  make timing unavailable. Independent FPS freshness remains Issue #55.
- Verification on test revision `d2ef686` (this follow-up changes only docs):
  `npm run typecheck` PASS; `npm run build` PASS (including test typecheck);
  `npm test` PASS, 174 tests across 20 files. Focused collector: 7/7 PASS.
- `CI=1 npm run verify` PASS: both typechecks, 174 unit/contract/integration
  tests, 54 desktop/mobile Chromium E2E passes and 4 expected skips (3.9 min,
  1 worker), then production build. No E2E retries or flaky cases in this run.
  Skips: two unavailable WebGPU-adapter checks and two desktop-only parity
  checks on mobile. Vite retains the 1,060.55 kB minified JS chunk advisory.
- The default-parallel E2E suite was not rerun for this test/docs follow-up;
  its prior 12 failures remain recorded separately below and are not fixed by
  the serial pass.
- Hardware WebGPU / physical timestamp freshness: **NOT_RUN**. Software
  WebGL2/SwiftShader and fake ports do not establish hardware timestamp cadence
  or freshness. TV1/TV5 re-review and human approval remain required.

## Historical checkpoint — 27/10/2026 — reviewed head b9bf795

- Base `dev@09723af`, head `b9bf795`. The PR body at review time recorded
  source typecheck/build PASS, 173 unit/contract/integration tests PASS, and
  serial `CI=1 npm run verify` PASS with 54 E2E passes and 4 expected skips.
  These are prior-run evidence, not the new 174-test run.
- Separately, the default-parallel E2E run at that head recorded 42 passes,
  4 skips and 12 timeout/polling failures under 10 workers. The serial pass
  does not turn that parallel run into a pass or prove the flakes fixed.

## Historical checkpoint — 27/10/2026 — Issue #53 with dev@93fd267

- Branch `fix/53-measurement-age` integrates `dev@93fd267` through a normal
  merge. This brings in the merged #63 composition/backend re-initialization
  flow plus current #48/#49 simulation updates. The merged composition session
  now reports `measurementAgeMs: null` while initialization is pending and
  forwards the active adapter status after initialization.
- This candidate keeps the #53 GPU timing freshness contract: sample age starts
  at compute submission, stale timing becomes null/unavailable, and valid FPS
  can remain in a sample when only GPU timing is stale. No CPU fallback is added.
- `CI=1 npm run verify`: PASS — both typechecks, 162 unit/contract/integration
  tests, 52 desktop/mobile Chromium E2E tests, two WebGPU-adapter skips, and
  production build. No E2E retries were needed. Existing Vite chunk warning
  remains (~1,061 kB minified). Physical GPU timing-age behavior remains
  **NOT_RUN** because this environment has no WebGPU adapter.

## Previous checkpoint — 26/10/2026 — Issue #53 review follow-up

- Branch `fix/53-measurement-age` now includes latest fetched `dev@e226697`.
  The local review-fix candidate timestamps GPU samples from compute submission,
  requests one query every 10 compute frames, and preserves valid FPS when only
  GPU timing is stale. FPS freshness remains the separate scope of Issue #55.
- `npm run verify`: source/test typechecks PASS; 139 unit/contract/integration
  tests PASS; Chromium desktop/mobile E2E 38 PASS, 2 WebGPU adapter cases
  skipped; build PASS with the existing ~1,055 kB chunk warning. Focused
  collector/adapter regressions: 18/18 PASS. Physical GPU timing-age behavior
  is **NOT_RUN**.
- PR #63 remains open and its pending `RendererStatus` omits required
  `measurementAgeMs`; keep #62 draft until TV1 resolves merge-order
  compatibility and TV1/TV5 re-review the contract/collector behavior.
  This records the state before #63 merged into `dev` on 27/10; retain as
  historical evidence only.

## 27/10/2026 — dev `38a1d05`: #61 merged after the `09723af` reconciliation

- PR #61 (`885b812`) merged into `dev` at `38a1d05`. It guards runtime recovery
  against late init/dispose races, adopts a recovered canvas without an id
  precondition, keeps start intent during recovery, and resets FPS and INV-1
  timing state on failed recovery. The #52 checkpoint below records the
  branch-level evidence; physical WebGPU device-loss recovery remains NOT_RUN.

## 27/10/2026 — dev reconciliation at `09723af`

- The reconciliation baseline was `dev@09723af` (27/10/2026). It includes the
  transactional backend Apply/re-init (#63 at `93fd267`), deterministic lifetime
  respawn (#48 at
  `5802055`), frozen vortex parameters (#49 at `e226697`) and the GPU readback
  parity harness (#50 at #75/`09723af`). The earlier #40/#33/#42/#44/#60 merges
  remain in `dev`.
- #63 replaced the next-init-only model: Apply replaces the adapter and canvas
  without a reload, preserves configuration and pause intent, clears measurements
  while initialization is pending, and rolls back a failed switch. The
  `RendererSession` stages candidates transactionally and owns generation and
  disposal; only `RendererStatus.actual` identifies the backend that ran.
- #48/#49: config identity includes `spawnRadius`, `lifetime` and (vortex-only)
  `vortexDamping`; `vortexRadius` is not a public field.
- Docs-only reconciliation (#45): README, architecture and team ownership now
  describe this behavior. Earlier checkpoints below are preserved as history and
  do not describe current state.
- Verification before the dev merge: local `git diff --check` clean,
  `npm run typecheck`, `npm run build` and `npm test` PASS (162 tests); E2E was
  not rerun locally. CI `verify` at `62fedb8` PASS (it includes `test:e2e`).
- Verification after merging `dev@38a1d05`: local `git diff --check` clean,
  `npm run typecheck` and `npm run build` PASS (205 modules); unit/E2E were not
  rerun locally for this docs branch. CI at the pushed head is the current gate.
- NOT_RUN: physical WebGPU execution, physical-GPU numeric parity, live GPU
  timing, fair measured two-backend benchmark, MVP acceptance and release. #75's
  WebGL2 readback evidence is software-rendered (SwiftShader), not physical-GPU
  proof.

## 27/10/2026 — Issue #52 recovery branch synchronized with latest dev

- Branch `fix/52-runtime-device-loss` includes latest `dev@09723af`, which
  includes the composition-owned backend re-initialization flow (#63), the
  Vortex parameter contract (#49), lifetime/respawn work (#48), and the GPU
  readback parity harness (#50).
- Runtime adapter recovery still replaces its canvas after WebGPU loss. The
  shared canvas factory now resolves the currently connected preview canvas,
  so a later user-requested backend switch stages from the replacement rather
  than a detached canvas. UI resize observation remains on the stable host.
- Re-review verification: source and test typechecks pass; `npm test` passes
  172 unit/contract/integration tests, the production build passes (205
  modules), and the focused desktop/mobile backend-reinit and runtime-context-
  loss E2E set passes 26/26 without retries. This focused set includes id-less
  canvas replacement. The existing Vite >500 kB chunk warning remains.
- Physical WebGPU loss remains **NOT_RUN**; browser E2E uses synthetic WebGL2
  context loss and test-double canvas replacement, not hardware recovery proof.

## 26/10/2026 — PR #63 TV1 review fixes

- Merged latest `dev@a6e460d` into the existing feature branch via `89bb87c`;
  merged #44/#60 source is preserved. No published history was rewritten.
- All seven TV1 findings have code/regression changes: transactional staging and
  rollback, explicit switch results/toasts, guarded initial start, capability-safe
  E2E, generation-specific requested backend, preserved fallback content, and one
  shared production/fixture canvas factory. Human re-review remains required.
- Test mapping and integration boundaries are in the
  [review-fix evidence](04-testing/backend-reinit-review-fixes-2026-10-26.md).
  Final full verify PASS: 139 unit/contract/integration tests, 52 desktop/mobile
  E2E PASS and two WebGPU-adapter skips, both typechecks and production build.
  No retries in the final full run; an earlier timeout is recorded in the evidence.
  The initial handoff below records historical evidence, not current verification.
- #61 still needs TV3 canvas recovery/pause fixes and an agreed recovery ownership
  API with TV1. #62 stays Draft pending freshness fixes and TV1/TV5 contract review;
  #63 does not invent its fields. #64 is a separate benchmark-runner candidate.
- #14 stays open pending acceptance wording for the negative `uiState` regression.
  #16/#49 hash and Vortex decisions remain open; #55 waits #62; #56 waits #16/#49.
  #43/#51 source is merged but their owners still need to confirm Issue closure.
- Physical WebGPU, GPU readback parity (#50), lifetime/respawn (#48), fair measured
  benchmark (#58), MVP acceptance and release remain separate unmet gates.

## 26/10/2026 — TV4 Issue #54 backend re-initialization candidate

> Historical checkpoint restored verbatim from `dev@09723af`. PR #63
> superseded this initial candidate; the evidence and next steps below describe
> that earlier run, not the current #53 revision.

- Baseline: `dev@ac364912`; branch `feat/54-backend-reinit`, assigned to TV4
  (`duyanhtr130905`). Backend selection now has an explicit Apply action that
  replaces the adapter and canvas without page reload. Configuration and pause
  intent survive; measurements are cleared while initialization is pending.
- Composition owns generations/disposal; UI stays mounted once and retains one
  poller and host ResizeObserver. `RendererPort` and backend/simulation source
  are unchanged. TV1 composition and TV3 lifecycle review are required.
- Focused evidence: 10 session/composition integration tests PASS; six new
  desktop/mobile E2E checks PASS, including real production backend apply.
  Full `CI=1 npm run verify` PASS: typechecks, 140 unit/integration tests,
  44 browser E2E passed and two WebGPU skips, production build. Evidence is in
  [backend re-init handoff](04-testing/backend-reinit-2026-10-26.md).
- #16 remains BLOCKED by #49/hash/Vortex owner decisions; #55 by Draft #62 and
  freshness contract review; #56 by #16/#49. These are not included in #54.
- Hardware WebGPU, numeric GPU parity, fair benchmarks and MVP/release acceptance
  remain NOT_RUN. New tests exercise WebGL2/fallback in this environment and
  explicitly labelled fake ports for races/failure paths. Do not infer GPU parity.
- Next: human TV1/TV3 review → address findings → owner merge; TV2/TV1 settle
  #49/hash; TV1/TV5 settle #62 before TV4 continues #16/#55/#56. No self-approval,
  merge, release or direct push to dev/main is part of this candidate.

## 26/10/2026 — #49/#48 merged; #50 GPU readback checkpoint

- #49 froze the public vortex parameters to `vortexStrength` + `vortexDamping`
  (no `vortexRadius`); schema v2, `LabConfig`, `SimulationConfig` and the adapter
  share one default and validation rule. No hardcoded damping uniform.
- #48 added deterministic seed-based lifetime respawn to the CPU reference and
  both TSL kernels, with `spawnRadius`/`lifetime` uniform wiring. `delta = 0`
  remains a strict no-op, including for expired particles.
- #49 merged in #73 and #48 in #74. #50 adds a real GPU readback harness:
  WebGL2 (SwiftShader) passes 6/6 cases, including primed zero-delta and
  immutable-seed checks; 3/3 corrupt readbacks fail validation. The validator
  unpacks vec3 readback by the backend stride (3 packed WebGL2, 4 padded WebGPU),
  so the same harness accepts both layouts. WebGPU is SKIPPED with an explicit
  missing-adapter reason.
  Evidence: [GPU kernel readback parity](04-testing/gpu-kernel-parity-2026-10-26.md).
- #50 is in PR #75 and has not merged. No release, physical-WebGPU execution or
  physical-GPU acceptance is implied by the software-rendered WebGL2 evidence.

## 26/10/2026 — dev reconciliation at `a6e460d`

- Current `dev` is `a6e460d` (26/10/2026). It includes adapter/fallback #40 at
  `04f1522`, live RendererStatus UI #33 at `ac36491`, collector-test fix #42 at
  `dc7bb3a`, zero-delta kernel #44 at `94a4c22` and capability-probe removal
  #60 at `a6e460d`.
- #13 and #42 are merged and closed; the adapter, WebGL2 fallback/timing,
  RendererStatus UI and capability-probe removal are in `dev`. This checkpoint
  corrects the stale "under review"/"pending #42" statements in README,
  architecture, ownership and this file (#45). Earlier checkpoints below are
  preserved as history and do not describe current state.
- Docs-only change: `git diff --check` clean; `npm run typecheck` and
  `npm run build` PASS. Source/test suites were not rerun for this docs change.
- NOT_RUN: physical WebGPU execution, GPU numeric parity, live GPU-timing
  evidence and the two-backend benchmark run. Benchmark-runner source is
  proposed in PR #64, not merged. #14 and #51 remain open for their own
  acceptance reconciliation; #16 remains blocked on shared hash/Vortex
  decisions.

## 25/10/2026 — TV4 integration of dev `04f1522`

- PR #40 is merged: #12 adapter, #13 WebGL2 fallback/timing and composition
  are preserved unchanged in PR #33's integration result. No backend/contract
  or simulation implementation was changed by TV4.
- #33 adds UI-only initialization projection (no backend/metric claim until
  init completes), with Promise-controlled loading tests and production WebGL2
  live-FPS/pause/resume tests. Invalid/paused GPU timing remains null/unavailable.
- #42 remains head `43563fe`, conflict-free against this dev baseline, with
  successful head CI. TV3 review is requested and still pending; no replacement
  approval or unnecessary synchronization commit was made.
- #16 remains blocked on owner-confirmed hash scope and Vortex mapping.
  #18 belongs to TV1 with TV5 runtime evidence; neither task is implicitly done
  by this UI integration. Physical WebGPU/parity/benchmark acceptance is NOT_RUN.
- Verification and next gate: see the current section of the
  [UI handoff](04-testing/UI-live-status-2026-10-24.md). Human TV1 re-review of
  the new #33 head is required; no PR merge or release is authorized here.
- Local source/test typechecks and `CI=1 npm run verify` PASS: 134 tests,
  38 desktop/mobile E2E passed, two WebGPU skips, build passed. Remote CI for
  the pushed head is a separate gate; these results do not establish GPU parity.

## Historical checkpoints (superseded by the current section above)

> **25/10/2026 — issue #14 timing projection follow-up:** UI now rejects zero GPU
> timing even if a producer marks it available, matching `RendererPort` and the
> pending #40 producer. A small positive duration shows `<0.01 ms` instead of
> rounding to zero. Source/test typechecks, 120 unit/integration tests and the
> production build passed on this TV4 branch; desktop/mobile Chromium E2E passed
> 32 tests with two WebGPU skips. UI fixture tests are not GPU timing evidence.
> PR #40 remains unmerged and WebGPU hardware/timestamp evidence is still open.
> Earlier checkpoints below are historical.

> **25/10/2026 — issue #14 integration checkpoint:** PR #33's branch now
> incorporates `dev@140eb41` (merged adapter #12). Source typecheck, test
> typecheck, production build and 119 unit/integration tests passed locally.
> Four focused production/fallback Chromium checks passed on desktop/mobile;
> the full browser suite passed 32 tests with two WebGPU skips when run with
> one worker. This
> environment has no WebGPU adapter, so WebGPU runtime proof and benchmark
> remain open. See [live status handoff](04-testing/UI-live-status-2026-10-24.md).

> **24/10/2026 — issue #14 draft, feat/14-ui-live-status:** the UI now has only
> RendererStatus-based state projection; synthetic backend/fixture query helpers
> are removed. Polling, failure/recovery and metric clearing are tested against
> an explicitly injected FakeRenderer. PR #32 is merged; draft PR #33 targets
> dev. GPU integration is not accepted: adapter #12/#15 and real browser evidence remain
> pending. See [live status handoff](04-testing/UI-live-status-2026-10-24.md).
> **24/10/2026 — dev update after #38:** composition root #15 has merged at
> `de6665a`; production still uses an unavailable placeholder pending adapter
> #12. PRs #39/#40 now propose adapter/fallback changes and require review and
> runtime evidence. Issue #37 remains open while the collector test repair in
> #38 is assessed. The checkpoint below uses the earlier `888626a` baseline.

> **24/10/2026 — workflow/current-dev checkpoint (#36):** dev at `888626a`
> includes #32 UI controls and #35 shared TSL kernels. Adapter #12, fallback
> #13 and composition #15 remain pending; GPU runtime/parity/benchmark NOT_RUN.
> TV4 #33 is a draft live-status candidate into dev; #16 is blocked on shared
> hash/Vortex decisions. Four legacy branches have been renamed with identical
> SHAs. See [workflow audit and next actions](05-management/workflow-audit-2026-10-24.md)
> and [CONTRIBUTING](../CONTRIBUTING.md). Prior checkpoints below are historical.

> **24/10/2026 — TV4 issue #9/#25 branch checkpoint:** UI now consumes an
> injected RendererPort, with explicit FakeRenderer browser tests and no
> Canvas2D preview. Production main initializes a placeholder port and shows
> unavailable until #12 supplies the real adapter; this is not GPU acceptance.
> README reflects this branch's behavior. See
> [handoff and verification](04-testing/UI-renderer-port-2026-10-24.md).
> Previous checkpoints below are historical, not current branch state.

> Cập nhật GitHub ngày **22/10/2026**: xem
> [snapshot theo từng nhánh và kế hoạch PR](05-management/github-progress-2026-10-22.md)
> và [kiểm tra TV4 hôm nay](04-testing/TV4-pr-verification-2026-10-22.md).
> Nội dung dưới đây là checkpoint TV4 ngày 11/10; các câu “chưa push/chưa PR”,
> pending và kết quả test bên dưới chỉ mô tả thời điểm đó.

**Cập nhật:** 11/10/2026
**Nhánh làm việc:** feat/tv4-week1-ui-ux
**Gate hiện tại:** TV4 pre-integration + quality tooling hoàn tất, chờ review contract và ghép engine.

## Đã hoàn thành phía TV4

- Use case, UI requirements, wireframe, mô tả UI và interaction spec tuần 1.
- UI responsive và Canvas2D preview trung thực về giới hạn.
- Preset schema v1, validation chặt, import/export và unit tests.
- View-model trạng thái runtime độc lập engine.
- Fixture: initializing, ready WebGPU, fallback WebGL2, unsupported, error.
- Design tokens, reduced-motion, alert/status semantics, trạng thái disabled.
- Ma trận state, test cases và tài liệu bàn giao pre-integration.
- Ajv dùng trực tiếp JSON Schema v1; Vitest thay Node test runner.
- Playwright E2E desktop/mobile, axe-core WCAG scan và ảnh evidence tự động.

## Đang chờ

- TV1 xác nhận lifecycle/API adapter và hướng hợp nhất lịch sử Git.
- TV2 xác nhận mode, range vật lý và cách apply config WebGPU.
- TV3 xác nhận fallback reason/actual backend.
- TV5 xác nhận PerformanceSnapshot, chu kỳ cập nhật và E2E/benchmark.
- Thiết lập default branch để sau theo chỉ đạo của chủ repo.
- Quality tooling ngày 11/10 đã được commit cục bộ trên nhánh TV4; chưa push/chưa mở PR.

## Kiểm tra chất lượng

| Kiểm tra | Trạng thái |
|---|---|
| Baseline typecheck | Đạt |
| Baseline unit tests | Đạt 6/6 |
| Typecheck sau thay đổi | Đạt |
| Unit tests sau thay đổi | Đạt 17/17 |
| Playwright E2E | Đạt 10/10, desktop + mobile Chromium |
| axe-core WCAG A/AA | Đạt 2 viewport × 4 state, 0 violation sau sửa contrast |
| Production build | Đạt, Vite 6.4.4, 190 modules transformed |
| Ảnh tự động | Đạt 2/2 test; 4 ảnh `automated-*` mới |

## Ba việc tiếp theo

1. Khi người dùng cho phép: push nhánh TV4 và mở PR theo chiến lược lịch sử Git do TV1 chốt.
2. TV1/TV2/TV3/TV5 review contract; sau khi có engine, mở rộng E2E/benchmark thật.
3. Chỉ mở rộng Firefox/WebKit hoặc Storybook khi có nhu cầu tích hợp cụ thể; không đổi kiến trúc UI hiện tại.
