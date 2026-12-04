# Studio visual audit (#138)

Captured in Chromium 156.0.8078.4 on Windows 10.0.26300, using the production
application with the WebGL2 adapter on SwiftShader. Images are browser
screenshots, including areas outside the canvas. The product's PNG capture is
pending a renderer contract. No GPU compute timing was available in this sample.

| View | Baseline | Candidate |
| --- | --- | --- |
| Desktop 1440 × 900 | [Prototype](studio-before-desktop.png) | [Studio and gallery](studio-after-desktop.png) |
| Mobile 390 × 844 | [Prototype](studio-before-mobile.png) | [Studio and gallery](studio-after-mobile.png) |

Baseline: the 78 px rail and headline consumed simulation area; particle footage
was clipped in the initial desktop viewport and the control panel required a
long mobile page. The decorative grid directly crossed the particle view.

Round 1: the review found low prominence of the telemetry and unclear desktop
Inspector discovery (both P2). The temporary mobile E2E fixture banner
displaced the bottom controls relative to pointer coordinates (P2 test
environment issue). Round 2 enlarged desktop metric text, labeled the desktop
Inspector action, and moved the fixture banner out of document flow. The
mobile sheet still hides part of the viewport while open, with the close button
and playback dock remaining available. The current material renders opaque
square points. Soft particle shading depends on #136/#137.

| Criterion | Score |
| --- | ---: |
| Art direction | 13/15 |
| Viewport-first composition | 15/15 |
| Typography, spacing and alignment | 13/15 |
| Control usability | 12/15 |
| Desktop and mobile responsive layout | 9/10 |
| Accessibility | 8/10 |
| Interaction and feedback | 7/10 |
| Avoidance of generic template patterns | 9/10 |
| UI author assessment | 86/100 |

The rubric covers the implemented shell and controls. FX, direction presets and
PNG are still blocked, and physical GPU and independent acceptance are separate
gates. Inspect focus and camera routing in the current browser and on a phone
before acceptance.

## Responsive and focus remediation

The images above record the earlier visual review. The current layout uses
the measured header height to place telemetry and feedback, reserves the
playback row, and gives the Inspector the remaining space. The 320 × 568
fallback state reproduced the original collision on both Playwright projects.
The three mobile range failures were also reproduced using native Tab.
The Inspector now uses scroll padding equal to the focus outline's extent
plus one pixel for fractional geometry.
