import { byId } from '../dom.ts';
import { formatFps, formatGpuTiming } from '../state/runtimeState.ts';
import type { UiRuntimeState } from '../state/runtimeState.ts';

const phaseLabels: Record<UiRuntimeState['phase'], string> = {
  initializing: 'INITIALIZING',
  ready: 'READY', fallback: 'FALLBACK ACTIVE',
  unsupported: 'UNSUPPORTED', error: 'RENDERER ERROR',
};

function updateText(id: string, text: string): void {
  const element = byId<HTMLElement>(id);
  if (element.textContent !== text) element.textContent = text;
}

export function renderRuntimeStatus(state: UiRuntimeState): void {
  const shell = byId<HTMLElement>('lab-shell');
  if (shell.dataset.runtimePhase !== state.phase) shell.dataset.runtimePhase = state.phase;
  updateText('runtime-phase-label', phaseLabels[state.phase]);
  updateText('actual-backend', state.backendLabel);
  updateText('backend-detail', state.backendDetail);
  updateText('runtime-fps', formatFps(state));
  updateText('runtime-fps-detail', state.fpsDetail);
  updateText('gpu-timing', formatGpuTiming(state));
  updateText('gpu-timing-detail', state.gpuTimingDetail);

  document.querySelectorAll<HTMLButtonElement | HTMLInputElement>('[data-runtime-control]').forEach(control => {
    if (control.disabled !== state.controlsDisabled) control.disabled = state.controlsDisabled;
  });

  const notice = byId<HTMLElement>('runtime-notice');
  if (!state.notice) {
    notice.hidden = true;
    return;
  }
  notice.hidden = false;
  if (notice.dataset.tone !== state.notice.tone) notice.dataset.tone = state.notice.tone;
  const role = state.notice.tone === 'error' ? 'alert' : 'status';
  if (notice.getAttribute('role') !== role) notice.setAttribute('role', role);
  updateText('runtime-notice-title', state.notice.title);
  updateText('runtime-notice-message', state.notice.message);
}
