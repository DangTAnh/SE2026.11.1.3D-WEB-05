# VT-121 integration handoff

## Scope and Git provenance

- Issue #84 tracks one-step Undo for a validated Preset v2 file import.
- Official `origin/dev` baseline at checkout is `1b18d58b12a21bf1fb2ca4b870f558f67a7cfd05`.
- Historical BTCN3 branch `feat/tv4-bt3-vt121-undo-import-v2` remains at `55d17b540659ca8365016ad6a1153f0122c58cd5`. PR #81 is closed without merge. Its source, tests, review threads, report and measurements remain on that ref.
- Functional implementation and regression commit `bb79979ef9c2ca2fe810d230d6334e2f6f760bc7`. The local validation and HTTP benchmark use `024422a25acfdb966f2f9f45b3696dcb18f5e098`, which adds the independent harness. The handoff and measurement-data commit follows on `feat/84-undo-preset-import`.
- Issue #84 remains open with one assignee, `duyanhtr130905`. The latest public comment requests group integration confirmation and an NFR acceptance authority. This candidate is for independent technical acceptance. Authorized group confirmation is required before opening a Draft PR into `dev`.

[Issue #84](https://github.com/DangTAnh/SE2026.11.1.3D-WEB-05/issues/84) · [latest integration decision request](https://github.com/DangTAnh/SE2026.11.1.3D-WEB-05/issues/84#issuecomment-7374884678) · [closed PR #81 and review history](https://github.com/DangTAnh/SE2026.11.1.3D-WEB-05/pull/81) · [original plan, strategy, historical results, follow-up and acceptance dossier](https://github.com/DangTAnh/SE2026.11.1.3D-WEB-05/tree/55d17b540659ca8365016ad6a1153f0122c58cd5/docs/04-testing).

## Compatibility and source mapping

| Area | Candidate behavior on dev | Integration review |
|---|---|---|
| Exact count | The document stores the integer untouched. The slider uses step 1. `applyConfig` rebuilds and seeds a changed count, with one application per successful operation. | #142 adds an exact input; the simulated merge updates the typed input from the restored config and routes its edits through the combined invalidator. |
| Per-mode fields | The existing schema and complete nested `LabConfig` travel across the same port without field-specific reconstruction. | #142 field bindings and #143 Inspector edits need to invalidate the file history where they change the active document. |
| Inactive mode values | Capture and restore both nested mode objects. | Keep full document equality in the tests after adding field controls. |
| Document name | UI metadata remains outside `RendererPort`. Missing `name` stays absent on export after Undo. | Gallery also carries a name, and its history policy requires a group decision. |
| Latest import intent | The current generation semantics move into `presetFile.ts`. Selection clears the native input before awaiting. Even a newer invalid file supersedes the pending read. Undo invalidates only the read before consuming history. | Retain the distinction between invalidating pending reads and invalidating file history when adding new entry points. |
| Renderer rejection | `importUndo.ts` attempts a synchronous predecessor re-apply. If both operations throw, the error retains both causes. The UI shows inconsistent-renderer status and the previous Undo remains available for explicit retry. | A successful synchronous re-apply does not establish physical GPU state or rollback of asynchronous compute. |
| Count rebuild | `app.ts` delegates reseeding on count change to `applyConfig`. Same-count import or Undo uses one reset. A successful rollback re-applies parameters and relies on rebuild when an actual count change occurs. | FakeRenderer checks count and call order. Adapter rebuild and lifecycle are owned by TV2/TV3. |
| Backend recovery | TV4 leaves the stable `RendererSession` and adapter recovery untouched. Explicit backend selection/apply invalidates file history and pending reads. Restoring the preference does not invoke backend reinitialization. | Recovery applies the latest accepted session config when replacing the renderer. In-flight asynchronous GPU failure and physical device-loss rollback remain outside the synchronous UI contract. |
| Studio Inspector/Gallery | The candidate exposes Undo only beside JSON file import. | #143 conflicts in `controlBindings.ts` and `template.ts`. Reconcile the Undo button in the Preset panel, preserve Inspector mutation invalidation, and let Gallery cancel pending reads without routing it through file import. The group must decide whether Gallery selection keeps or clears existing file Undo, and whether any future Gallery Undo is in scope. |
| Runtime visual state | Preset v2 `config.camera` fields and rendering fields are restored. The optional #152 FX state and named camera view preset live at runtime. No additional values enter the snapshot or `configHash`. | #152 caches FX and the camera view separately through backend replacement. Test the resulting view after both features reach dev, since document camera parameters also reach the adapter. |

Source mapping from #81 into the current candidate:

- `src/presets/importUndo.ts` preserves schema validation of snapshot and file, deep isolation and the private per-mount Symbol. This is an internal capability boundary.
- `src/ui/controls/presetFile.ts` exposes the current #98 generation behavior for deterministic deferred-read tests.
- `src/ui/controls/controlBindings.ts` binds the native one-use Undo, preserves #98's synchronous file-input clearing and routes deliberate config/default/backend actions through history and read invalidation. Pause/resume and simulation reset keep their existing intent behavior.
- `src/ui/app.ts` distinguishes rejected apply, committed config with failed reset, and failed rollback. Re-apply on rollback does not call the separate reset. `src/ui/template.ts` places a native disabled-by-default Undo button in the preset actions. Keyboard activation returns focus to Import after Undo is consumed. The toast announces success, warning or failure.
- `preset.ts`, Preset v2 schema, configHash, shared renderer interface, renderer lifecycle, dependency lockfile and shared Playwright config retain the dev versions.

## AC1–AC5 evidence

| Gate | Current automated evidence |
|---|---|
| AC1 | Unit tests verify deep independent predecessor, consecutive import, apply rejection, rollback failure and committed reset warning. E2E checks both document export and port configuration. |
| AC2 | E2E restores the full document, both modes, named and absent name, backend preference and exact counts 65,536/500,000 using FakeRenderer. Undo disables after one use. |
| AC3 | Real parser tests cover malformed JSON, schema boundaries, empty input, 1 MB accepted, oversize rejection, latest file read rejection and preserved history. E2E checks full export and Undo after invalid selections. |
| AC4 | Unit tests reject use of a different Symbol for import, Undo, inspecting or invalidating history. Each UI mount owns its capability. Account authorization is out of scope. |
| AC5 | Existing #98 suite plus historical reselection and Undo tests cover latest-intent races, invalid newer reads, manual, defaults, backend preference and explicit Apply backend, Undo during a pending read, stale success/rejection, unmount and same native path reselection. |

Historical assertions were carried forward. An initial focused run found that the new failed-rollback copy broke #98's existing error prefix expectation on both projects. The message now retains the generic apply error prefix and additionally reports possible renderer inconsistency. The symptom was fixed in production copy with the original assertion left in place. Local focused result after correction is 70/70 desktop and mobile Chromium, one worker, retries 0 through normal HTTP. The 71 focused unit tests passed after an initial RED because the two module entry points were absent from dev. Keyboard focus, Tab, Enter, disabled state, live status and move back to the Import button were checked in both viewports. Mobile means Chromium emulation.

## Integration checks

Git three-way simulation at `024422a` found the following. This checks textual integration, with runtime evidence scoped to the checked-out candidate unless stated below.

| Change | Head | Result |
|---|---|---|
| [#142](https://github.com/DangTAnh/SE2026.11.1.3D-WEB-05/pull/142) | `7240d2119b4fb7c1d65f5b9e95b49d27ccf222a7` | Merge tree clean. Inspected the resulting invalidation path for exact count and per-mode fields. |
| [#143](https://github.com/DangTAnh/SE2026.11.1.3D-WEB-05/pull/143) | `50948ba55bceb9c12671987f6b09420666626337` | Content conflicts in control bindings and preset markup, and the Gallery callback signature needs reconciliation. |
| [#144](https://github.com/DangTAnh/SE2026.11.1.3D-WEB-05/pull/144) | `1811bf2a713bd310d3682108861eeed9b8c125b4` | Merge tree clean. FPS freshness flows through the existing status refresh path. |
| [#152](https://github.com/DangTAnh/SE2026.11.1.3D-WEB-05/pull/152) | `9f0b48f10797eb567a766246e9285586078e3ab4` | Merge tree clean. Shared runtime visual ports stay separate from Undo. |

## Verification and CI

| Check | Local result at the tested SHA |
|---|---|
| G0 | PASS for source typecheck and production build. The existing bundle-size advisory remains. |
| Focused tests | PASS 71 unit and 70 desktop/mobile E2E. |
| Full Verify | PASS 488 unit/integration, 175 E2E, 25 SKIP across backend capability and project applicability. Both typechecks and build passed. |
| Load | PASS 6 tests across 4 shared load suites. VT-121's browser campaign runs independently. |
| Accessibility | PASS existing A/AA axe checks and the new Undo keyboard/focus/live feedback scenarios on desktop/mobile Chromium. |
| GitHub CI | The [branch CI history](https://github.com/DangTAnh/SE2026.11.1.3D-WEB-05/actions/workflows/ci.yml?query=branch%3Afeat%2F84-undo-preset-import) is the record for final-head Verify and Load. Compare the run head SHA to the branch commit. A manual CI run verifies the branch, while merge checks will depend on the future PR and its base. |

From the candidate checkout:

~~~powershell
npm ci
npx playwright install chromium
npm run typecheck
npm run build
npx playwright test tests/e2e/undoImportV2.spec.ts tests/e2e/presetReselect.spec.ts tests/e2e/preset-intent.spec.ts --retries=0
npm run verify
npm run test:load
~~~

## Performance protocol and raw results

The original requirement is 200 concurrent users/tasks with p95 ≤ 5,000 ms. Historical evidence remains **NOT_MET**, and 200-user concurrency remains **NOT_VERIFIED**. The historical 200-submitted/pool10 campaign measured p95 of 5155.5662, 4803.5604 and 5154.3228 ms with zero errors over 600 jobs. It used intercepted Vite and its own pinned browser. The historical controller-only Node benchmark and the intercepted Vite transport were audited. The normal HTTP workload and diagnostic profile here run through their own configuration.

The controlled experiment sends the same three assertions and native file/Undo actions as the historical browser harness. A round creates 10 desktop Chromium contexts/pages with FakeRenderer and one warmup per context, then queues 200 jobs together. It runs one job at a time per context with zero retries and no concurrent test process. End-to-end latency starts before the first worker claims a job and ends after restored speed and disabled Undo assertions (or error). Service starts when the worker claims a job, with queue latency computed per job. Quantiles use nearest rank, every sample is retained, and throughput uses total round wall time. Current Playwright/Chromium and normal HTTP are shared by the A/B campaign. Historical and new applications use their respective lockfiles. The current dev baseline lacks Undo, so historical `55d17b5` is the functional control.

The run used Node v22.16.0, Chromium 159.0.8154.6, Windows 10.0.26300, Intel Core i5-12450HX, 12 logical CPUs and 25,463,480,320 bytes of RAM. The file was 515 bytes with count 65,536 and Vortex at speed 2. A is historical `55d17b5` and B is candidate `024422a`. Six independent normal-HTTP rounds ran in the order A/B/B/A/A/B. A seventh, instrumented candidate round is diagnostic.

| Round | Revision | p50 (ms) | p90 (ms) | p95 (ms) | p99 (ms) | Jobs/s | Errors |
|---:|---|---:|---:|---:|---:|---:|---:|
| 1 | A | 3343.267 | 6088.402 | 6516.081 | 6633.518 | 29.970 | 0/200 |
| 2 | B | 3519.676 | 6237.753 | 6606.409 | 6853.720 | 29.053 | 0/200 |
| 3 | B | 3428.147 | 6146.542 | 6454.413 | 6626.647 | 29.843 | 0/200 |
| 4 | A | 3407.090 | 6174.578 | 6527.852 | 6640.205 | 29.697 | 0/200 |
| 5 | A | 3581.221 | 6262.764 | 6578.130 | 6812.417 | 29.329 | 0/200 |
| 6 | B | 3425.801 | 6106.022 | 6444.351 | 6615.086 | 30.193 | 0/200 |
| 7 | profile | 3553.557 | 6286.499 | 6587.957 | 6802.990 | 29.331 | 0/200 |

These are all seven rounds, with 0/1,200 errors on the A/B campaign and 0/200 in the diagnostic. All six uninstrumented p95 results exceeded 5,000 ms. A median round-p95 was 6,527.852 ms and B was 6,454.413 ms. B had both the fastest and slowest round. Different app revisions and lockfiles, sample size and host variation prevent attribution of this difference to the Undo implementation. The older intercepted-Vite/Chromium results remain a separate campaign.

All 1,400 raw job records and app-side diagnostic samples are in [the integration evidence directory](vt121-integration-evidence). Each job includes queue, service and latency plus the file-input, import-assertion, native Undo-click and final-assertion intervals. The seven file hashes are in [SHA256SUMS.txt](vt121-integration-evidence/SHA256SUMS.txt).

In the candidate's three comparison rounds, per-round queue p95 was 6,106.023–6,237.755 ms and service p95 was 393.200–429.597 ms. The diagnostic distinguishes the host Playwright clock from the browser clock.

| Diagnostic phase | Calls | Mean (ms) | p95 (ms) |
|---|---:|---:|---:|
| File input (Playwright) | 200 | 66.001 | 89.914 |
| Import assertion (Playwright) | 200 | 29.973 | 41.293 |
| Native Undo click (Playwright) | 200 | 182.964 | 275.387 |
| Final assertions (Playwright) | 200 | 59.201 | 82.869 |
| File read (browser async wall) | 200 | 0.490 | 1.100 |
| JSON parse | 600 | 0.013 | 0.100 |
| Schema validation | 600 | 0.019 | 0.100 |
| Snapshot creation inclusive | 400 | 0.084 | 0.200 |
| applyConfig including fake port and argument clone | 400 | 0.034 | 0.100 |
| UI controls synchronization | 400 | 0.352 | 0.500 |
| Import transaction inclusive | 200 | 0.603 | 0.800 |
| Undo restoration inclusive | 200 | 0.605 | 0.800 |

Browser timers have about 0.1 ms resolution and several phases are nested. Queue values come from each sample before percentile calculation. Host-side Undo click includes locator resolution, actionability, browser scheduling and the protocol. Queue waiting dominates the measured tail and native click is the largest measured service interval. The experiment did not isolate a slow production controller phase. The candidate carries the correctness changes and the diagnostic harness. TV5 can use the per-job evidence to evaluate the harness and schedule capacity, while TV2/TV3 own physical GPU cost.

Reproduce using the same harness checkout for both applications. Install each application's own lockfile in advance. Set `VT121_ROOT` to the detached historical checkout for A and to the candidate checkout for B. Launch one Playwright process per round in the same A/B order. Preserve stdout for each run and use the profile run with the tested candidate source.

~~~powershell
$env:VT121_ROOT = (Get-Location).Path
$env:VT121_PROFILE = '0'
npx playwright test --config bench/playwright.vt121.config.ts
$env:VT121_PROFILE = '1'
npx playwright test --config bench/playwright.vt121.config.ts
Remove-Item Env:VT121_ROOT, Env:VT121_PROFILE
~~~

## NFR disposition and decisions

The protocol proposed for group approval retains the mixed file import/Undo workload, explicitly states preset byte distribution, and schedules 200 simultaneously active independently scoped sessions with sufficient capacity on an isolated test environment. A common monotonic submission timestamp and the restored-document/Undo-disabled assertions define latency. Record per-job queue/service/error samples, nearest-rank quantiles, environment and actual concurrency. Use at least three independently reset runs with a fixed warmup protocol and report every valid run. Decide in advance whether every run must satisfy p95 and how the error budget is assessed. The group must name the acceptance authority and approve the protocol before interpreting it as conforming evidence. Physical GPU capacity and GPU recovery require separate hardware measurements.

- **TV1/TV5:** Confirm the integration sequence and applicable review/CI gates. The new benchmark config is independent of the shared Playwright config.
- **TV4 and group:** Resolve #143 shared files and decide how Gallery affects existing file-Undo history. Preserve #142 exact-count/per-mode behavior after those branches are integrated.
- **Accountable NFR owner:** Record a decision on the workload, endpoints, estimator, run count, authority and the outstanding 200-concurrent gate. Historical `NOT_MET` and `NOT_VERIFIED` remain visible.
- **Independent reviewer:** Use the branch and evidence above to assess AC1–AC5. Technical evidence and human acceptance are separate gates.
