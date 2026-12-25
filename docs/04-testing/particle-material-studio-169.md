# Shared particle material verification — Studio v1.2.0 candidate (2026-12-23, #169)

**Scope:** verify the shared TSL particle material (`createParticleMaterial` +
`createParticleBuffers` + `createPostProcessing`) on the v1.2.0 Studio
candidate across actual WebGPU and forced WebGL2. No `src/` file changed: the
matrix exposed no material regression, so kernel formulas, simulation config,
schema and `configHash` are untouched.

**Baseline:** `dev@b66c785` (includes #143 Studio, #161, #172 and #140).
**Tested revision:** `200f29a22f55e0e7d527f5513360fec7f6974ce9` on
`test/169-particle-material-verification`. Its source, lockfile and existing
tests are identical to `dev@b66c785`; it adds only the #169 matrix fixture/spec.
**Harness:** `tests/e2e/fixtures/particle-material-matrix.ts`
**Spec:** `tests/e2e/particle-material-matrix.spec.ts`
**Raw evidence:** [`evidence/169/particle-material-matrix.json`](evidence/169/particle-material-matrix.json)
**Screenshots:** [`screenshots/169/`](screenshots/169/)

## Environment

| Item | Value |
|---|---|
| OS | Windows 11 Home Single Language 10.0.26300 |
| Node | v24.22.1 |
| Playwright | 1.66.0 |
| Browser | Chromium 160.0.8195.19, headed |
| WebGPU adapter | NVIDIA, architecture `ampere` (actual backend `webgpu`) |
| WebGL2 renderer | `ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 Ti Laptop GPU (0x000025A0) Direct3D11 vs_5_0 ps_5_0, D3D11)` |
| Host GPU | NVIDIA GeForce RTX 3050 Ti Laptop GPU, driver `32.0.16.2124` (Intel Iris Xe also present) |

Headless Chromium on this host has no WebGPU adapter, so headless/CI runs
exercise WebGL2 (SwiftShader) and record WebGPU as `SKIP`/`NOT_RUN`. The headed
run above is the physical-GPU evidence for both actual backends. The actual
backend is read from the renderer (`isWebGPUBackend` / `isWebGLBackend`), never
from the requested preference.

## Deterministic scenes and preset

1. **Material matrix fixture** (`particle-material-matrix.html`, 480 × 360):
   real `createParticleMaterial` over real shared buffers, camera `z = 10`,
   FOV 60, particle size 5, particle colour `#ff3b3b`, background `#07111f`.
   - Matrix: 3 particles at `x = -3.4 / 0 / +3.4`, age fractions
     `0.5 / 0.5 / 0.92`, velocities `0 / (4, 0, 0) / 0` (the centre particle
     saturates the velocity ramp). Covers solid / velocity / age × normal /
     additive blend × bloom off / on (12 cells per backend). Bloom uses the real
     `createPostProcessing` pipeline with strength 2, radius 0.4, threshold 0.
   - Fade strip: 7 particles at age fractions
     `0, 0.04, 0.5, 0.85, 0.92, 0.99, 1`, normal and additive blend.
   - Blend overlap: 2 coincident particles at age 0.5, opacity 0.5, normal and
     additive blend.
2. **Production Studio smoke** (`/` for WebGPU, `/?webgl=1` for forced WebGL2,
   850 × 600): default v2 attractor preset with particle count `12000`, speed
   `2.5`, particle colour `#ff3b3b`, background `#07111f`. The preview is paused
   after 1.2 s; colour mode, bloom and additive blend are switched through the
   normal Studio controls and frames are captured through the product
   `#studio-png` download path.

## Result summary

| Path | WebGL2 (actual) | WebGPU (actual) | Evidence |
|---|---|---|---|
| Matrix: 12 cells (3 modes × 2 blends × bloom off/on) | PASS | PASS | `matrix-*-{solid,velocity,age}-{normal,additive}-{plain,bloom}.png` |
| Lifetime fade strip (normal + additive) | PASS | PASS | `fade-*-{normal,additive}.png` |
| Blend overlap (normal vs additive) | PASS | PASS | `blend-*-{normal,additive}.png` |
| Studio paused smoke (modes, bloom, additive) | PASS | PASS | `studio-*-{solid,velocity,age,age-bloom,additive,ui}.png` |
| `particle-material-depth.spec.ts` (fade over glow) | PASS | PASS | headed run, 2/2 |
| `count-rebuild.spec.ts` (paused colour redraw, rebuild) | PASS | PASS | headed run, 12/12 |
| `simulation-parity.spec.ts` (Attractor/Vortex readback) | PASS | PASS | headed run, 15 WebGL2 + 2 WebGPU cases |
| Shared material unit tests (`particle-material.test.ts`) | PASS | n/a | 4/4 |
| Shared layout unit tests (`attractor-kernel`, `vortex-kernel`, `parity-validation`) | PASS | n/a | 18/18 |
| Headless Chromium (SwiftShader) matrix + Studio smoke | PASS | NOT_RUN (no adapter) | 2 passed, 2 skipped |

No hardware path was unavailable on the headed host. On headless/CI hosts
without a WebGPU adapter, WebGPU is recorded as `SKIP`/`NOT_RUN`, never as a
pass or as WebGL2 fallback.

## Matrix measurements (actual backend)

Both backends produced the same lit-pixel counts and mean colours within a few
8-bit units. Plain frames (bloom off), normal blend:

| Mode | Backend | Left (age 0.5, still) | Centre (age 0.5, speed 4) | Right (age 0.92, still) |
|---|---|---|---|---|
| solid | WebGL2 / WebGPU | lit 5592, mean `[155, 69, 74]` | lit 5592, mean `[155, 69, 74]` | lit 5332, mean `[123, 56, 62]` |
| velocity | WebGL2 / WebGPU | lit 5592, mean `[155, 69, 74]` | lit 5956, mean `[163, 162, 160]` | lit 5332, mean `[123, 56, 62]` |
| age | WebGL2 / WebGPU | lit 5760, mean `[83, 148, 154]` | lit 5760, mean `[83, 148, 154]` | lit 5592, mean `[116, 98, 83]` |

- **Solid** keeps the base red hue on every particle regardless of speed.
- **Velocity** ramps the fast centre particle to hot white (`[163, 162, 160]`,
  brightness 484 vs 298 at rest) while resting particles keep the base colour.
- **Age** is cyan at mid-life (`[83, 148, 154]`) and warms/dims toward orange at
  age 0.92 (`[116, 98, 83]`, brightness 297 vs 386).
- **Blend state** is applied as requested in every cell: normal →
  `NormalBlending`, `depthWrite: true`; additive → `AdditiveBlending`,
  `depthWrite: false`.

### Bloom on/off legibility

Bloom spreads the glow and adds light in every mode and blend setting on both
backends. WebGL2/WebGPU totals (identical within rounding):

| Mode / blend | Plain lit / light | Bloom lit / light | Lit × | Light × |
|---|---:|---:|---:|---:|
| solid / normal | 16,516 / 3,735,484 | 88,471 / 12,998,308 | 5.36 | 3.48 |
| solid / additive | 16,516 / 3,792,436 | 90,300 / 13,197,983 | 5.47 | 3.48 |
| velocity / normal | 16,880 / 4,921,696 | 114,405 / 17,351,696 | 6.78 | 3.53 |
| velocity / additive | 16,880 / 4,963,196 | 113,519 / 17,336,147 | 6.73 | 3.49 |
| age / normal | 17,112 / 5,178,140 | 107,653 / 17,390,108 | 6.29 | 3.36 |
| age / additive | 17,112 / 5,203,040 | 108,582 / 17,500,724 | 6.35 | 3.36 |

All three particles remain legible in every bloom cell (each region keeps
> 26,000 lit pixels and brightness > 290).

### Lifetime fade envelope

Brightness of the 7-particle fade strip (normal / additive; both backends):

| Age fraction | 0 | 0.04 | 0.5 | 0.85 | 0.92 | 0.99 | 1.0 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Normal brightness | 193 | 276 | 328 | 330 | 262 | 102 | 0 |
| Additive brightness | 195 | 280 | 334 | 335 | 266 | 102 | 0 |
| Normal lit pixels | 4580 | 4602 | 4774 | 4714 | 4628 | 1450 | 0 |
| Additive lit pixels | 4582 | 4602 | 4774 | 4714 | 4628 | 1472 | 0 |

The spawn ramp rises from partial intensity, holds through 0.85, fades out over
the last 15%, and the expired particle at age 1 is culled (0 lit pixels).

### Blend overlap

Two coincident particles at opacity 0.5 (both backends):

| Blend | Lit pixels | Total light | Material |
|---|---:|---:|---|
| Normal | 5592 | 1,259,852 | `NormalBlending`, `depthWrite: true` |
| Additive | 5592 | 1,385,724 | `AdditiveBlending`, `depthWrite: false` |

Additive accumulates ~1.10× the light of normal blending on the same overlap.

## Studio production smoke (paused)

Frames captured through `#studio-png` while the preview stayed paused; the
actual backend label and `READY` phase were asserted before and after the
switches.

| Frame | WebGL2 lit / light / mean | WebGPU lit / light / mean |
|---|---|---|
| solid | 144,522 / 56,599,268 / `[226, 110, 111]` | 144,376 / 56,579,357 / `[226, 110, 111]` |
| velocity | 145,029 / 76,062,997 / `[151, 212, 217]` | 144,860 / 76,040,201 / `[152, 212, 217]` |
| age | 145,128 / 76,801,761 / `[141, 220, 223]` | 144,889 / 76,536,270 / `[138, 220, 225]` |
| age + bloom | 510,000 / 178,368,242 / `[113, 144, 148]` | 510,000 / 177,818,808 / `[111, 144, 148]` |
| solid + additive | 145,118 / 97,277,509 / `[249, 238, 238]` | 144,958 / 97,158,497 / `[249, 238, 238]` |

- Solid is base red; velocity shifts toward white/cyan and is brighter than
  solid; age shifts blue/cyan; all three modes produce distinct frames
  (> 100 changed pixels for solid↔velocity, > 1000 for solid↔age and
  velocity↔age).
- Bloom on the age frame raises light from ~76.5M to ~178M and spreads glow
  across the full 850 × 600 frame while remaining legible.
- Turning bloom off restores the plain solid frame within 2% light; additive
  blend raises light from ~56.6M to ~97.2M and differs from normal blend.
- The existing `count-rebuild` paused-colour test reads the rendered position
  attribute back from the GPU and confirms positions do not advance when colour
  changes while paused (PASS on both backends).

## Fade over glow and paused redraw

- `particle-material-depth.spec.ts` (headed, both backends): a fading particle
  in front of a bright particle does not erase the glow behind it
  (`behindExpired === visible`, `behindFading >= 0.95 × visible`). PASS.
- `count-rebuild.spec.ts` (headed, both backends): paused colour change redraws
  the cloud without advancing positions; count rebuild and UI rebuild cases
  PASS (12/12).

## Attractor/Vortex parity and shared attribute layout

`simulation-parity.spec.ts` ran headed on both actual backends at the tested
revision: 15/15 WebGL2 cases and 2/2 WebGPU cases passed. Maximum readback
deltas against the CPU reference (`step()`):

| Backend / mode | Steps | Max position | Max velocity | Max age |
|---|---:|---:|---:|---:|
| WebGL2 / attractor | 60 | 2.83e-7 | 3.58e-7 | 0 |
| WebGL2 / vortex | 60 | 5.96e-7 | 5.96e-7 | 0 |
| WebGL2 / attractor (respawn) | 40 | 1.80e-6 | 1.27e-7 | 0 |
| WebGL2 / vortex (respawn) | 40 | 1.79e-6 | 9.69e-8 | 0 |
| WebGL2 / attractor speed 0.1 | 60 | 0 | 2.98e-8 | 0 |
| WebGL2 / vortex speed 3 | 60 | 2.62e-6 | 1.43e-6 | 0 |
| WebGL2 / attractor speed 3 (respawn) | 40 | 1.79e-6 | 0 | 0 |
| WebGL2 / attractor dt 0.1 clamp, speed 3 | 20 | 1.43e-6 | 4.77e-7 | 0 |
| WebGPU / attractor (respawn) | 40 | 1.91e-6 | 1.12e-7 | 0 |
| WebGPU / vortex (respawn) | 40 | 2.03e-6 | 8.94e-8 | 0 |

The remaining WebGL2 damping/radius/zero-delta cases passed with max position
delta ≤ 2.98e-8; seeds were unchanged in every case. The 3 corrupt-readback
cases failed with validation reasons and the 8 out-of-range parameter cases
failed before GPU work, as required.

Shared attribute layout is unchanged and pinned by unit tests:

- `createParticleBuffers` provides `positions`, `velocities`, `ages`, `seeds`
  and the shared uniforms (`spawnRadius`, `lifetime`, `strength`, `radius`,
  `damping`, `vortexDamping`, `delta`); `attractor-kernel.test.ts` and
  `vortex-kernel.test.ts` assert the shared buffers, defaults and distinct
  kernels.
- `parity-validation.test.ts` pins the backend readback layouts: WebGL2 keeps
  packed `vec3` (`itemSize` 3) while WebGPU pads `vec3` to `vec4` (`itemSize`
  4), with `ages`/`seeds` scalar readbacks stripped of tail padding.

## Verification commands and results

Run at tested revision `200f29a22f55e0e7d527f5513360fec7f6974ce9`:

| Gate | Result |
|---|---|
| `npm run typecheck` | PASS |
| `npm run typecheck:tests` | PASS |
| `npm run build` | PASS (Vite chunk-size warning only) |
| `npm test` | 468/468 PASS (37 files) |
| `npx vitest run tests/unit/particle-material.test.ts tests/unit/attractor-kernel.test.ts tests/unit/vortex-kernel.test.ts tests/unit/parity-validation.test.ts` | 22/22 PASS (4 files) |
| `npx playwright test tests/e2e/particle-material-matrix.spec.ts --project=desktop-chromium --grep-invert "@evidence" --headed --retries=0 --workers=1` | 4/4 PASS (22.4 s) |
| `npx playwright test tests/e2e/particle-material-depth.spec.ts tests/e2e/count-rebuild.spec.ts tests/e2e/simulation-parity.spec.ts --project=desktop-chromium --headed --retries=0 --workers=1` | 17/17 PASS (38.4 s) |
| `npx playwright test tests/e2e/particle-material-matrix.spec.ts --project=desktop-chromium --grep-invert "@evidence" --retries=0 --workers=1` (headless) | 2 passed (WebGL2 SwiftShader), 2 skipped (WebGPU unavailable) |
| `npx playwright test tests/e2e/particle-material-matrix.spec.ts --project=desktop-chromium --headed --grep "@evidence" --retries=0 --workers=1` | 1/1 PASS; wrote screenshots and JSON |

## Screenshots and artifacts

The paths below are the original recorded captures. For a new run, the
`@evidence` test writes a fresh `material-evidence` bundle in its Playwright
output directory. Its summary uses `CAPTURED` for a backend that produced files.
Use the separate matrix and Studio smoke results to establish a pass.
The original JSON used `PASS` to mark capture completion; the test results
above are the separate verification for that recorded revision.

- Matrix (per backend, 12 cells each):
  `docs/04-testing/screenshots/169/matrix-{webgl2,webgpu}-{solid,velocity,age}-{normal,additive}-{plain,bloom}.png`
- Fade strip: `fade-{webgl2,webgpu}-{normal,additive}.png`
- Blend overlap: `blend-{webgl2,webgpu}-{normal,additive}.png`
- Studio frames: `studio-{webgl2,webgpu}-{solid,velocity,age,age-bloom,additive,ui}.png`
- Measurements: `docs/04-testing/evidence/169/particle-material-matrix.json`

## Handoff and remaining notes

- Evidence is ready for #139 and #171 (TV5) and the #169 acceptance checklist.
- No shared material change was needed; if a follow-up changes
  `src/simulations/shared/particleMaterial.ts`, request review from justcoffeee
  (TV3).
- Covered: actual WebGPU and forced WebGL2 on physical NVIDIA hardware, all
  three colour modes, lifetime fade, both blends, bloom on/off, fade-over-glow,
  paused colour redraw without position advance, Attractor/Vortex numeric
  parity and shared attribute layout.
- Not covered: performance/benchmark claims, other GPUs/browsers, or WebGPU on
  headless/CI hosts without an adapter (recorded as `NOT_RUN`/`SKIP`).
