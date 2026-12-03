# Preset v2 control readiness (#56)

## Delivered count slice

The slider keeps its integer step and only commits on change. The paired number
input accepts exact values including 65536 and 500000. Edits invalidate an older
file read immediately. Enter or native change commits a valid number once.
Empty, fractional and out-of-range drafts report an error with the previous
configuration still active. An imported preset or Restore Defaults resynchronizes
both inputs. The maximum can be selected with either input.

## TV2 confirmation pending

Mode-specific fields use step 0.001 in [Preset v2](preset-schema-v2.schema.json).

| Group | Schema ranges | Observed mapping at dev e8b1f20 |
| --- | --- | --- |
| Attractor | strength 0.2–4, radius 0.5–50, damping 0.8–1 | shared strength/radius/damping uniforms |
| Vortex | strength 0.2–4, damping 0.8–1 | shared strength/vortexDamping uniforms |
| Shared | spawn radius 1–100 and lifetime 0.5–20, both step 0.001 | spawnRadius and lifetime uniforms |

For the per-mode controls, obtain TV2 confirmation on live update versus reset
and accepted labels/units. Keep inactive mode values and commit through
LabConfig. There is no vortexRadius in v2. Keep this PR separate from Studio
#138. Both workstreams touch the Sim markup and binding; once the first merges,
normal-merge dev in the other branch and place these controls in the Studio Sim
panel without duplicating the count, strength or preset actions.

