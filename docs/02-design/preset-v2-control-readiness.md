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
| `simulation.spawnRadius` | 1–100 world units, 0.001 | Shared `spawnRadius` uniform. Affects future respawns and seeds at the next reset or rebuild. |
| `simulation.lifetime` | 0.5–20 simulation seconds, 0.001 | Shared `lifetime` uniform. Next running compute step evaluates each age against the new lifetime. |
| `modes.attractor.attractorStrength` | 0.2–4, 0.001 | Active attractor `strength` uniform for tangential acceleration. |
| `modes.attractor.attractorRadius` | 0.5–50 world units, 0.001 | Active attractor `radius` uniform for the outside-orbit damping threshold. |
| `modes.attractor.attractorDamping` | 0.8–1, 0.001 | Active attractor `damping` uniform for velocity outside the radius. |
| `modes.vortex.vortexStrength` | 0.2–4, 0.001 | Active vortex `strength` uniform for tangential acceleration. |
| `modes.vortex.vortexDamping` | 0.8–1, 0.001 | Active `vortexDamping` uniform for per-step velocity scaling. |

The mapping follows [adapter config application](../../src/simulations/rendererAdapter.ts#L474)
and [uniform updates](../../src/simulations/rendererAdapter.ts#L630) at `dev@e8b1f20`.
The [attractor](../../src/simulations/shared/attractorKernel.ts#L25) and
[vortex](../../src/simulations/shared/vortexKernel.ts#L24) kernels apply
damping as shown above. [Initialization](../../src/simulations/shared/particleBuffers.ts#L44)
and [respawn](../../src/simulations/shared/respawn.ts#L22) read the shared uniforms.
Parameter edits update only the selected field and use the existing
live config path. Switching mode continues to reset the simulation, while the
inactive mode's values stay in the document and reach the renderer on selection.
TV2 confirmation of the live behavior and units remains pending.

Both #56 and #138 touch Sim markup and bindings. After the first lands,
normal-merge dev into the remaining branch and reconcile the shared controls
in the Studio Sim panel, then rerun the combined browser checks.
