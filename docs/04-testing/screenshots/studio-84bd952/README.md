# Studio integration preview for #138

Captured on Windows with headed Chromium 1255, NVIDIA Ampere, actual WebGPU, DPR 1. Each row shows the running application and the same Inspector with different tabs. The viewport widths are CSS pixels. No fake port, FX prototype or simulated measurements were used.

| Viewport | HUD | Simulation | Visual and camera | Gallery |
| --- | --- | --- | --- | --- |
| 1440 × 1000 | [HUD](studio-1440-hud.jpg) | [Sim](studio-1440-sim.jpg) | [Visual](studio-1440-visual.jpg) | [Presets](studio-1440-presets.jpg) |
| 390 × 844 | [HUD](studio-390-hud.jpg) | [Sim](studio-390-sim.jpg) | [Visual](studio-390-visual.jpg) | [Presets](studio-390-presets.jpg) |

Source was local candidate 84bd952167cb3f5d11adfdbbf2f44dbe08d08890, combining #143 at 08b5ab43ab2382cbb246a17af5497d4aa75bc472 with #144 at 0049247fef9003aad8db393c09d1a5abe083c6bd (includes dev cd45310). This branch only stores evidence. Its own application source and the published #143 head differ from the captured candidate. No claim of Linux CI acceptance or production support for #137/#159.

Reproduce after integration with npm ci and npm run dev. Open the root page in WebGPU-capable Chromium, confirm the actual badge, allow several status polls, then open Inspector and switch tabs. Confirm the document scroll width matches the viewport.
