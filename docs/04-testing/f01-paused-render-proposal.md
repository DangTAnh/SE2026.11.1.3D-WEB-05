# F01 paused rendering proposal

Base `09abe8dab69277ed978edfa62ad48277a5a8f53d` (Draft PR #143). This review
branch targets the renderer lifecycle decision with TV1/TV3/TV5.

## Windows comparison

The original production paused-preset import test ran in alternating order,
one worker and zero retries. Both variants used the pinned Chromium,
ANGLE SwiftShader, an 850 × 600 desktop viewport, DPR 1, actual WebGL2, the
same 65536-particle start config/camera and the same 2000-particle vortex import.
The production test and its pixel thresholds stayed unchanged.

| Production test duration | Trial 1 | Trial 2 | Trial 3 | Median |
| --- | --- | --- | --- | --- |
| Original | 37.7 s | 34.8 s | 45.8 s | 37.7 s |
| On demand | 13.7 s | 13.4 s | 15.3 s | 13.7 s |

Both variants passed all three trials. The median improved by about 64%.
This supports a mitigation and neither reproduces nor closes the Linux
CI timeout. [Verify on the original PR](https://github.com/DangTAnh/SE2026.11.1.3D-WEB-05/actions/runs/47282987742/attempts/2)
was cancelled after repeated failures in the import scenario.

## Lifecycle behavior

The animation callback still updates OrbitControls and frame delta. A pause
draws its final dirty frame. Camera change events, appearance/config edits,
reset, resize and a new scene mark the view for rendering. Running frames
continue to compute and render. The stable paused scene no longer resubmits
draws. The render gate leaves the compute-query path and INV-1 intact.

The added production WebGL2 probe counts raster draws in an idle interval of
eight animation callbacks. Original RED was 106 → 122 draws. Candidate
GREEN held the count steady and drew again for drag, auto-rotate, appearance,
reset, resize and resume. A unit test simulates the repeated camera change
event used by damping. The base renderer does not enable damping.
The existing production regressions cover paused import/count rebuild,
backend re-initialization, context loss and timing read failures.

The #103 readback fixture previously waited for three actual draw calls at
startup and after a paused rebuild, then waited for three more during the
idle check. That assumption timed out with the on-demand renderer. The
proposed fixture waits for an actual presentation tied to each initialization
or rebuild and then samples again after three animation callbacks. It still
validates the same GPU position buffer, visual extent, unchanged paused
positions and running render counts. TV5 review of the fixture is required
alongside the renderer change.

## Owner decisions

1. Confirm the invalidation list for the current renderer and run this
   candidate once through full Linux Verify after owner acceptance.
2. In #137, temporal effects must keep requesting a render while they
   accumulate or decay, and camera presets must continue requesting frames
   until damping settles.
3. A pending frame-boundary PNG capture must request a frame even when paused.
   The adapter needs to complete or cancel capture against its active generation.
