import { cloneConfig, DEFAULT_CONFIG } from '../presets/preset.ts';
import type { LabConfig } from '../presets/preset.ts';
import type { RendererPort } from '../core/renderer/RendererPort.ts';
import type { BackendSwitchResult } from '../composition/backendSwitch.ts';
import { bindLabControls, renderLabControls } from './controls/controlBindings.ts';
import { bindStudio } from './controls/studio.ts';
import { bindVisualControls } from './controls/visual.ts';
import { createSparkline } from './overlays/sparkline.ts';
import { byId } from './dom.ts';
import { createToastController } from './notifications.ts';
import { renderRuntimeStatus } from './overlays/statusOverlay.ts';
import { createInitializingRuntimeState, createRendererRuntimeState } from './state/runtimeState.ts';
import { createLabMarkup } from './template.ts';
import { measureRendererTarget } from './rendererTarget.ts';

/** The composition root owns init/canvas binding; UI only consumes the injected port. */
export function prepareLabUI(root: HTMLElement): HTMLCanvasElement {
  root.innerHTML = createLabMarkup();
  renderRuntimeStatus(createInitializingRuntimeState());
  const canvas = root.querySelector<HTMLCanvasElement>('#preview-canvas');
  if (!canvas) throw new Error('Không tìm thấy canvas xem trước');
  return canvas;
}
export function mountLabUI(
  root: HTMLElement,
  port?: RendererPort,
  options: {
    initialConfig?: Readonly<LabConfig>;
    isInitializing?: () => boolean;
    reinitializeBackend?: () => Promise<BackendSwitchResult>;
  } = {},
): () => void {
  let config: LabConfig = cloneConfig(options.initialConfig ?? DEFAULT_CONFIG);
  // Metadata belongs to the preset document, never to RendererPort parameters.
  // Ordinary edits and simulation reset retain it; restoring defaults clears it.
  let presetName: string | undefined;
  let disposed = false;
  let configApplied = !port;

  if (!root.querySelector('#preview-canvas')) prepareLabUI(root);

  const canvas = root.querySelector<HTMLCanvasElement>('#preview-canvas');
  if (!canvas) throw new Error('Không tìm thấy canvas xem trước');
  const rendererPort = port;
  const canvasHost = canvas.parentElement ?? canvas;
  const getRendererTarget = () => measureRendererTarget(canvasHost);
  const resizeObserver = rendererPort?.resize
    ? new ResizeObserver(() => rendererPort.resize?.(getRendererTarget()))
    : null;
  if (resizeObserver) resizeObserver.observe(canvasHost);

  const toast = createToastController();
  const disposeStudio = bindStudio();
  const visual = bindVisualControls(root, rendererPort, toast.notify);
  const fpsHistory = createSparkline(byId<SVGPathElement>('fps-history'), 5);
  const gpuHistory = createSparkline(byId<SVGPathElement>('gpu-history'), 0.1);
  const clearHistory = (): void => {
    fpsHistory.clear();
    gpuHistory.clear();
  };
  let previousCanvas = canvas;
  let previousBackend: ReturnType<RendererPort['getStatus']>['actual'] | undefined;
  let backendRequest = 0;

  const refreshStatus = (sample = false): void => {
    if (disposed) return;
    if (options.isInitializing?.()) {
      clearHistory();
      renderRuntimeStatus(createInitializingRuntimeState());
      return;
    }
    if (!configApplied) {
      visual.refresh();
      clearHistory();
      renderRuntimeStatus(createRendererRuntimeState(undefined, true));
      return;
    }
    try {
      const status = rendererPort?.getStatus();
      visual.refresh(status?.actual);
      const state = createRendererRuntimeState(status);
      renderRuntimeStatus(state);
      const currentCanvas = root.querySelector<HTMLCanvasElement>('#preview-canvas');
      if (currentCanvas && currentCanvas !== previousCanvas) {
        clearHistory();
        previousCanvas = currentCanvas;
      }
      if (previousBackend !== state.actualBackend || !status?.running || state.controlsDisabled) clearHistory();
      previousBackend = state.actualBackend;
      if (sample && status?.running && !state.controlsDisabled) {
        fpsHistory.sample(state.fps);
        gpuHistory.sample(state.gpuTimeMs);
      }
      const running = status?.running ?? false;
      const toggle = byId<HTMLButtonElement>('toggle-preview');
      const playIcon = running ? 'Ⅱ' : '▶';
      if (toggle.textContent !== playIcon) {
        toggle.textContent = playIcon;
        toggle.setAttribute('aria-label', running ? 'Tạm dừng xem trước' : 'Tiếp tục xem trước');
      }
    } catch {
      visual.refresh();
      clearHistory();
      renderRuntimeStatus(createRendererRuntimeState(undefined, true));
    }
  };

  const resetSimulation = (): void => {
    clearHistory();
    try { rendererPort?.reset(); }
    catch { throw new Error('Không thể khởi tạo lại mô phỏng. Vui lòng thử lại.'); }
  };

  const updateConfig = (next: LabConfig, shouldReset = false, metadata?: { name?: string }): void => {
    if (disposed) return;
    const countChanged = next.simulation.particleCount !== config.simulation.particleCount;
    try {
      rendererPort?.applyConfig(cloneConfig(next));
    } catch {
      renderLabControls(config);
      throw new Error('Không thể áp dụng cấu hình. Cấu hình trước vẫn được giữ trong UI.');
    }
    configApplied = true;
    if (shouldReset || countChanged) clearHistory();
    config = cloneConfig(next);
    if (metadata) presetName = metadata.name;
    renderLabControls(config);
    if (shouldReset && !countChanged) {
      try { resetSimulation(); }
      catch {
        refreshStatus();
        throw new Error('Cấu hình đã được áp dụng. Không thể khởi tạo lại mô phỏng; vui lòng thử Reset.');
      }
    }
    refreshStatus();
  };

  const disposeControls = bindLabControls({
    getConfig: () => config,
    updateConfig,
    getPresetDocument: () => ({ schemaVersion: 2, app: '3D-WEB-05',
      ...(presetName === undefined ? {} : { name: presetName }), config: cloneConfig(config) }),
    importPresetDocument: document => updateConfig(document.config, true,
      document.name === undefined ? {} : { name: document.name }),
    restoreDefaults: () => {
      updateConfig(cloneConfig(DEFAULT_CONFIG), true, {});
      visual.restoreDefaults();
    },
    resetSimulation: () => { resetSimulation(); refreshStatus(); },
    toggleSimulation: () => {
      if (!rendererPort) return;
      if (rendererPort.getStatus().running) rendererPort.pause();
      else rendererPort.start();
      refreshStatus();
    },
    applyBackend: () => {
      if (!options.reinitializeBackend) return;
      const request = ++backendRequest;
      const task = options.reinitializeBackend();
      refreshStatus();
      void task.then(result => {
        if (disposed || request !== backendRequest || result.outcome === 'superseded') return;
        const backend = result.actual === 'webgpu' ? 'WebGPU' : 'WebGL2';
        if (result.outcome === 'failed' || result.actual === 'unavailable') {
          toast.notify(result.retainedPrevious
            ? `Không thể áp dụng backend. Vẫn sử dụng ${backend} trước đó.`
            : 'Không thể áp dụng backend. Không có renderer khả dụng; vui lòng thử lại.', 'error');
        } else if (result.actual === 'webgl2' && result.requested !== 'webgl2') {
          toast.notify('Đã áp dụng backend: WebGL2 fallback thay cho WebGPU.', 'info');
        } else {
          toast.notify(`Đã áp dụng backend: ${backend}.`);
        }
      }).catch(() => {
        if (!disposed && request === backendRequest) toast.notify('Không thể áp dụng backend. Vui lòng thử lại.', 'error');
      }).finally(() => { if (!disposed) refreshStatus(); });
    },
    notify: toast.notify,
  });

  byId<HTMLButtonElement>('apply-backend').disabled = !options.reinitializeBackend;

  renderLabControls(config);
  try {
    rendererPort?.applyConfig(cloneConfig(config));
    if (port) configApplied = true;
    refreshStatus();
  } catch {
    renderRuntimeStatus(createRendererRuntimeState(undefined, true));
  }

  const statusTimer = window.setInterval(() => refreshStatus(true), 500);
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    window.clearInterval(statusTimer);
    disposeControls();
    disposeStudio();
    visual.dispose();
    clearHistory();
    toast.dispose();
    resizeObserver?.disconnect();
  };
  return dispose;
}
