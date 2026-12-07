# Preset v2 control readiness (#56)

## Delivered count slice

The slider keeps its integer step and only commits on change. The paired number
input accepts exact values including 65536 and 500000. Edits invalidate an older
file read immediately. Enter or native change commits a valid number once.
Empty, fractional and out-of-range drafts report an error with the previous
configuration still active. An imported preset or Restore Defaults resynchronizes
both inputs. The maximum can be selected with either input.

## Phase 1 parameter behavior

The UI reads its bounds and step directly from [Preset v2](preset-schema-v2.schema.json).
Numeric fields commit on Enter or native change. An invalid draft stays visible
with an inline error. If the renderer rejects an edit, the field restores the
applied value. Editing a field leaves the preset name and other config values intact.

| Config path | Range and step | Consumer and application |
| --- | --- | --- |
| `simulation.particleCount` | 1000–500000, 1 particle | Rebuild and seed new buffers through `applyConfig`. |
| `simulation.spawnRadius` | 1–100 world units, 0.001 | Shared `spawnRadius` uniform. Initial positions at next reset/rebuild; future respawn positions; living particles keep their position until respawn. |
| `simulation.lifetime` | 0.5–20 simulation seconds, 0.001 | Shared `lifetime` uniform. The next running compute step evaluates each age against the new lifetime. Respawn runs only when `delta > 0`, so paused edits take effect on resume. Age advances by `age += delta`, where `delta = dt * speed` and `dt` is the clamped frame interval in seconds. |
| `modes.attractor.attractorStrength` | 0.2–4, 0.001 | Active attractor `strength` uniform for tangential acceleration. |
| `modes.attractor.attractorRadius` | 0.5–50 world units, 0.001 | Active attractor `radius` uniform for the outside-orbit damping threshold. |
| `modes.attractor.attractorDamping` | 0.8–1, 0.001 | Active attractor `damping` uniform for velocity outside the radius. |
| `modes.vortex.vortexStrength` | 0.2–4, 0.001 | Active vortex `strength` uniform for tangential acceleration. |
| `modes.vortex.vortexDamping` | 0.8–1, 0.001 | Active `vortexDamping` uniform for per-step velocity scaling. |

The mapping follows [adapter config application](../../src/simulations/rendererAdapter.ts#L474)
and [uniform updates](../../src/simulations/rendererAdapter.ts#L630).
The [attractor](../../src/simulations/shared/attractorKernel.ts#L27) and
[vortex](../../src/simulations/shared/vortexKernel.ts#L28) kernels apply
damping as shown above. [Initialization](../../src/simulations/shared/particleBuffers.ts#L47)
and [respawn](../../src/simulations/shared/respawn.ts#L22) read the shared uniforms.
Parameter edits update only the selected field and use the existing
live config path. Switching mode continues to reset the simulation, while the
inactive mode's values stay in the document and reach the renderer on selection.
On 7 December 2026, TV2 (Terivn) confirmed the phase 1 mapping, live update
behavior and units. The review used `904fbf7` for source mapping and
recorded `6f2bd9e` as the reviewed PR HEAD.
[TV2 review](https://github.com/DangTAnh/SE2026.11.1.3D-WEB-05/pull/142#pullrequestreview-6216811473)

Both #56 and #138 touch Sim markup and bindings. After the first lands,
normal-merge dev into the remaining branch and reconcile the shared controls
in the Studio Sim panel, then rerun the combined browser checks.
