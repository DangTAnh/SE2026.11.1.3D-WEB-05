# Studio UI design specification (#138)

## Intent and tasks

Keep the active particle field as the workspace. The dock groups mode changes and
playback. The Inspector groups adjustments, camera settings and preset files so
they can be found without permanently reserving canvas width.

## Layout exploration

| Criterion | A · Floating Studio HUD | B · Fixed technical workstation |
| --- | --- | --- |
| Desktop wireframe | Top bar, full canvas, optional right Inspector, bottom dock | Top bar, canvas beside fixed 320 px Inspector, bottom telemetry split |
| Mobile wireframe | Compact top bar and dock, optional bottom Inspector | Stacked canvas and scrolling parameter panel |
| Viewport and touch | Edge-to-edge with the Inspector closed | Canvas loses width on desktop, and controls often leave mobile viewport |
| Discovery and task efficiency | Persistent Inspector toggle, one tab per task | All groups immediately visible, more scanning |
| Accessibility and rendering cost | Native actions, roving tabs, one canvas, small overlays | Native controls and one canvas; simpler overlay routing |

Choose A. Preserve a dedicated stable canvas host for composition and resize.
Give floating surfaces opaque graphite backgrounds by default and enable
translucency selectively with a contrast floor. Pointer events outside the
surfaces reach the canvas. Mobile uses dynamic viewport height and safe-area
insets. The drawer scrolls internally while the dock remains available.

The HUD grid reserves an intrinsic top row for the header, a middle region
for readouts and Inspector, and a bottom row for playback. Portrait layouts
place the Inspector under the complete feedback stack. Compact landscape
puts feedback on the left and the Inspector on the right. The canvas host
keeps its own bounds during HUD changes. Inspector scroll padding includes
the full keyboard focus outline.

## Hierarchy and visual system

- Header contains product heading, renderer phase, actual backend and HUD actions.
- Dock contains mode buttons and playback. Runtime notices sit apart from telemetry.
- Inspector uses Sim, Visual & Camera and Presets tabs. Keep active tab on close.
- Palette uses graphite #0b0d10, surface #15181d, edge #30363f, text #e7ebf0,
  secondary #aab5c2 and cyan #4db8e8. Use system sans and tabular numerals.
- Use 4–8 px corners, compact labels and 44 px primary action targets. Focus
  outlines remain visible, including native range controls. Avoid decorative
  grid, fake particles, remote fonts and animated panel transitions.
- Use semantic native data controls. Keyboard tab widget uses arrows, Home and End.
  Closing the Inspector restores focus. HUD recovery uses a visible button plus H.
  Shortcut help is a native dialog with Escape and focus restoration.

## Interaction and measurement

F toggles fullscreen with a viewport-only theater fallback when the browser
rejects the request. Space/R/1/2 activate the matching enabled action.
Brackets open the Inspector or cycle tabs. Escape closes the Inspector when
focus is inside it. Shortcuts bypass form fields and IME composition. The
shortcut dialog can disable the page shortcuts, and the browser saves that
preference when storage is available. Buttons and tab navigation still work.
Preset selection shares the validated import commit path, supersedes pending
file reads and preserves file-input reselection and optional document names.

Telemetry samples on the existing 500 ms status timer with a 60-slot window.
Null/invalid values break the path. Stop/switch/reset/unavailable clears the
history. Canvas replacement clears the history when visible to the UI.
GPU compute timing uses the existing GPU-only age. FPS uses the renderer's
reported value with freshness explicitly undetermined pending #55.
Capability-specific FX, camera-angle presets and PNG depend on approved
adapter/session contracts. Keep unavailable actions out of the tab order.

## References and acceptance

[Spline UI](https://docs.spline.design/basics/understanding-splines-ui) informs the
viewport and dock hierarchy. [Blender Sidebar](https://docs.blender.org/manual/en/latest/editors/3dview/sidebar.html)
informs the toggleable contextual Inspector. [TouchDesigner](https://derivative.ca/UserGuide/Parameter_Dialog)
informs dense tabbed parameter groups. Impeccable informed critique passes;
UI UX Pro Max informed contrast and tokens; Taste, Hallmark and Anthropic
frontend design informed restraint; Vercel guidelines informed keyboard behavior.

Check desktop and mobile overflow, focus rings and focus recovery, exposed canvas
gestures, tab states, fallback notices, actual/backend labels, reduced motion,
gallery metadata, and empty or paused chart gaps with the app running.
