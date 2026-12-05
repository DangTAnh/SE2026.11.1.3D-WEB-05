import {
  cloneConfig,
  downloadPresetDocument,
  parsePresetDocument,
  type LabConfig,
  type PresetDocument,
} from '../../presets/preset.ts';
import { SHOWCASE_PRESETS } from '../../presets/gallery.ts';
import { byId } from '../dom.ts';
import type { ToastTone } from '../notifications.ts';
import { presetParameters, strengthRanges } from './presetParameters.ts';

const formatNumber = (value: number): string =>
  new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 }).format(value);

interface ControlCallbacks {
  getConfig: () => LabConfig;
  updateConfig: (next: LabConfig, resetSimulation?: boolean) => void;
  getPresetDocument: () => PresetDocument;
  importPresetDocument: (document: PresetDocument) => void;
  restoreDefaults: () => void;
  resetSimulation: () => void;
  toggleSimulation: () => void;
  applyBackend: () => void;
  notify: (message: string, tone?: ToastTone) => void;
}

function clearExactCountFeedback(input: HTMLInputElement): void {
  input.removeAttribute('aria-invalid');
  byId<HTMLElement>('particle-count-error').textContent = '';
}

export function renderLabControls(config: LabConfig): void {
  const strength = config.mode === 'attractor'
    ? config.modes.attractor.attractorStrength : config.modes.vortex.vortexStrength;
  byId<HTMLInputElement>('particle-count').value = String(config.simulation.particleCount);
  const exactCount = byId<HTMLInputElement>('particle-count-exact');
  exactCount.value = String(config.simulation.particleCount);
  clearExactCountFeedback(exactCount);
  byId<HTMLInputElement>('speed').value = String(config.simulation.speed);
  byId<HTMLInputElement>('particle-size').value = String(config.simulation.particleSize);
  byId<HTMLInputElement>('particle-color').value = config.rendering.particleColor;
  byId<HTMLInputElement>('visual-particle-color').value = config.rendering.particleColor;
  byId<HTMLInputElement>('background-color').value = config.rendering.backgroundColor;
  byId<HTMLInputElement>('opacity').value = String(config.rendering.opacity);
  byId<HTMLInputElement>('additive-blend').checked = config.rendering.additiveBlend;
  byId<HTMLInputElement>('camera-enabled').checked = config.camera.enabled;
  byId<HTMLInputElement>('camera-auto-rotate').checked = config.camera.autoRotate;
  byId<HTMLInputElement>('camera-auto-rotate').disabled = !config.camera.enabled;
  byId<HTMLInputElement>('camera-distance').value = String(config.camera.distance);
  byId<HTMLOutputElement>('opacity-value').textContent = formatNumber(config.rendering.opacity);
  byId<HTMLOutputElement>('camera-distance-value').textContent = formatNumber(config.camera.distance);
  const strengthInput = byId<HTMLInputElement>('strength');
  const { minimum, maximum, multipleOf } = strengthRanges[config.mode];
  strengthInput.min = String(minimum);
  strengthInput.max = String(maximum);
  strengthInput.step = String(multipleOf);
  strengthInput.value = String(strength);
  byId<HTMLElement>('strength-min').textContent = formatNumber(minimum);
  byId<HTMLElement>('strength-max').textContent = formatNumber(maximum);
  byId<HTMLSelectElement>('backend').value = config.backendPreference;
  for (const field of presetParameters) {
    const input = byId<HTMLInputElement>(field.id);
    input.value = String(field.read(config));
    input.removeAttribute('aria-invalid');
    byId<HTMLElement>(`${field.id}-error`).textContent = '';
    if ('mode' in field) byId<HTMLElement>(`${field.id}-field`).hidden = field.mode !== config.mode;
  }

  byId<HTMLOutputElement>('particle-count-value').textContent = formatNumber(config.simulation.particleCount);
  byId<HTMLOutputElement>('speed-value').textContent = `${formatNumber(config.simulation.speed)}×`;
  byId<HTMLOutputElement>('particle-size-value').textContent = `${formatNumber(config.simulation.particleSize)}`;
  byId<HTMLOutputElement>('particle-color-value').textContent = config.rendering.particleColor.toUpperCase();
  byId<HTMLOutputElement>('strength-value').textContent = formatNumber(strength);
  byId<HTMLElement>('strength-label').textContent =
    config.mode === 'attractor' ? 'Lực hút (Attractor)' : 'Lực xoáy (Vortex)';
  byId<HTMLElement>('mode-description').textContent = config.mode === 'attractor'
    ? 'Particle chuyển động theo quỹ đạo tiếp tuyến quanh tâm.'
    : 'Particle xoáy quanh tâm (minh họa).';
  byId<HTMLElement>('scene-mode').textContent =
    config.mode === 'attractor' ? 'ATTRACTOR FIELD' : 'VORTEX FIELD';

  (['attractor', 'vortex'] as const).forEach((mode) => {
    const button = byId<HTMLButtonElement>(`mode-${mode}`);
    button.classList.toggle('active', config.mode === mode);
    button.setAttribute('aria-pressed', String(config.mode === mode));
  });
}

export function bindLabControls(callbacks: ControlCallbacks): () => void {
  const disposers: Array<() => void> = [];
  let disposed = false;
  // Selection and deliberate config edits own intent, not file-read completion.
  let importGeneration = 0;
  const invalidateImport = (): void => { importGeneration += 1; };
  const listen = (
    element: HTMLElement,
    event: string,
    handler: EventListener,
  ): void => {
    const guarded: EventListener = (event) => {
      try { handler(event); }
      catch { callbacks.notify('Không thể cập nhật renderer. Vui lòng thử lại.', 'error'); }
    };
    element.addEventListener(event, guarded);
    disposers.push(() => element.removeEventListener(event, guarded));
  };

  const visualChanges: Record<string, (next: LabConfig, input: HTMLInputElement) => void> = {
    'visual-particle-color': (next, input) => { next.rendering.particleColor = input.value; },
    'background-color': (next, input) => { next.rendering.backgroundColor = input.value; },
    opacity: (next, input) => { next.rendering.opacity = input.valueAsNumber; },
    'additive-blend': (next, input) => { next.rendering.additiveBlend = input.checked; },
    'camera-enabled': (next, input) => { next.camera.enabled = input.checked; },
    'camera-auto-rotate': (next, input) => { next.camera.autoRotate = input.checked; },
    'camera-distance': (next, input) => { next.camera.distance = input.valueAsNumber; },
  };
  for (const [id, apply] of Object.entries(visualChanges)) {
    const input = byId<HTMLInputElement>(id);
    listen(input, 'input', () => {
      invalidateImport();
      const next = cloneConfig(callbacks.getConfig());
      apply(next, input);
      callbacks.updateConfig(next);
    });
  }

  const gallery = byId<HTMLElement>('gallery-list');
  gallery.replaceChildren();
  for (const preset of SHOWCASE_PRESETS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'gallery-item';
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    swatch.style.backgroundColor = preset.document.config.rendering.particleColor;
    swatch.setAttribute('aria-hidden', 'true');
    const name = document.createElement('strong');
    name.textContent = preset.document.name ?? '';
    const description = document.createElement('small');
    description.textContent = preset.description;
    const metadata = document.createElement('span');
    metadata.className = 'gallery-meta';
    const { mode, simulation } = preset.document.config;
    const modeLabel = mode === 'vortex' ? 'Vortex' : 'Attractor';
    metadata.textContent = `${modeLabel} · ${formatNumber(simulation.particleCount)} hạt · ${formatNumber(simulation.speed)}×`;
    button.append(swatch, name, metadata, description);
    gallery.append(button);
    listen(button, 'click', () => {
      invalidateImport();
      try {
        callbacks.importPresetDocument(parsePresetDocument(JSON.stringify(preset.document)));
        callbacks.notify('Đã tải preset ' + name.textContent + '.');
      } catch (error) {
        callbacks.notify(error instanceof Error ? error.message : 'Không thể tải preset.', 'error');
      }
    });
  }

  const numericFields = {
    speed: 'speed',
    'particle-size': 'particleSize',
  } as const;

  (Object.keys(numericFields) as Array<keyof typeof numericFields>).forEach((id) => {
    listen(byId<HTMLInputElement>(id), 'input', (event) => {
      invalidateImport();
      const value = Number((event.target as HTMLInputElement).value);
      const next = cloneConfig(callbacks.getConfig());
      next.simulation[numericFields[id]] = value;
      callbacks.updateConfig(next);
    });
  });

  listen(byId<HTMLInputElement>('strength'), 'input', (event) => {
    invalidateImport();
    const next = cloneConfig(callbacks.getConfig());
    const value = Number((event.target as HTMLInputElement).value);
    if (next.mode === 'attractor') next.modes.attractor.attractorStrength = value;
    else next.modes.vortex.vortexStrength = value;
    callbacks.updateConfig(next);
  });

  const exactCount = byId<HTMLInputElement>('particle-count-exact');
  const commitCount = (value: number): void => {
    const current = callbacks.getConfig();
    if (value === current.simulation.particleCount) return;
    const next = cloneConfig(current);
    next.simulation.particleCount = value;
    callbacks.updateConfig(next, true);
  };
  const commitExactCount = (): void => {
    if (!exactCount.validity.valid || !Number.isInteger(exactCount.valueAsNumber)) {
      exactCount.setAttribute('aria-invalid', 'true');
      const error = byId<HTMLElement>('particle-count-error');
      if (!error.textContent) error.textContent = 'Nhập số hạt nguyên từ 1.000 đến 500.000.';
      return;
    }
    clearExactCountFeedback(exactCount);
    const value = exactCount.valueAsNumber;
    exactCount.value = String(value);
    if (value === callbacks.getConfig().simulation.particleCount) return;
    invalidateImport();
    try {
      commitCount(value);
    } catch {
      exactCount.value = String(callbacks.getConfig().simulation.particleCount);
      byId<HTMLElement>('particle-count-error').textContent =
        'Không thể áp dụng số hạt. Số hạt trước đó vẫn được giữ.';
    }
  };
  listen(exactCount, 'input', () => {
    invalidateImport();
    clearExactCountFeedback(exactCount);
  });
  listen(exactCount, 'change', commitExactCount);
  listen(exactCount, 'keydown', (event) => {
    const key = event as KeyboardEvent;
    if (key.key !== 'Enter' || key.isComposing || key.repeat) return;
    key.preventDefault();
    commitExactCount();
  });

  for (const field of presetParameters) {
    const input = byId<HTMLInputElement>(field.id);
    const error = byId<HTMLElement>(`${field.id}-error`);
    const clearFeedback = (): void => {
      input.removeAttribute('aria-invalid');
      error.textContent = '';
    };
    const commit = (): void => {
      const current = callbacks.getConfig();
      if ('mode' in field && field.mode !== current.mode) return;
      const value = input.valueAsNumber;
      if (!input.validity.valid || !Number.isFinite(value)) {
        input.setAttribute('aria-invalid', 'true');
        const { minimum, maximum, multipleOf } = field.range;
        error.textContent = `Nhập từ ${formatNumber(minimum)} đến ${formatNumber(maximum)}, bước ${formatNumber(multipleOf)}.`;
        return;
      }
      input.value = String(value);
      if (value === field.read(current)) return;
      clearFeedback();
      invalidateImport();
      const next = cloneConfig(current);
      field.write(next, value);
      try {
        callbacks.updateConfig(next);
      } catch {
        input.value = String(field.read(callbacks.getConfig()));
        error.textContent = 'Không thể áp dụng. Giá trị trước đó vẫn được giữ.';
      }
    };
    listen(input, 'input', () => {
      invalidateImport();
      clearFeedback();
    });
    listen(input, 'change', commit);
    listen(input, 'keydown', (event) => {
      const key = event as KeyboardEvent;
      if (key.key !== 'Enter' || key.isComposing || key.repeat) return;
      key.preventDefault();
      commit();
    });
  }

  listen(byId<HTMLInputElement>('particle-count'), 'input', (event) => {
    invalidateImport();
    const value = Number((event.target as HTMLInputElement).value);
    byId<HTMLOutputElement>('particle-count-value').textContent = formatNumber(value);
  });
  listen(byId<HTMLInputElement>('particle-count'), 'change', (event) => {
    invalidateImport();
    commitCount((event.target as HTMLInputElement).valueAsNumber);
  });
  listen(byId<HTMLInputElement>('particle-color'), 'input', (event) => {
    invalidateImport();
    const next = cloneConfig(callbacks.getConfig());
    next.rendering.particleColor = (event.target as HTMLInputElement).value;
    callbacks.updateConfig(next);
  });

  listen(byId<HTMLSelectElement>('backend'), 'change', (event) => {
    invalidateImport();
    callbacks.updateConfig({
      ...callbacks.getConfig(),
      backendPreference: (event.target as HTMLSelectElement).value as LabConfig['backendPreference'],
    });
    callbacks.notify('Lựa chọn backend sẽ có hiệu lực ở lần khởi tạo renderer tiếp theo. Nhấn Áp dụng backend để khởi tạo ngay.', 'info');
  });

  listen(byId<HTMLButtonElement>('apply-backend'), 'click', () => {
    invalidateImport();
    callbacks.applyBackend();
  });

  (['attractor', 'vortex'] as const).forEach((mode) => {
    listen(byId<HTMLButtonElement>(`mode-${mode}`), 'click', () => {
      invalidateImport();
      callbacks.updateConfig({ ...callbacks.getConfig(), mode }, true);
    });
  });

  listen(byId<HTMLButtonElement>('toggle-preview'), 'click', () => {
    callbacks.toggleSimulation();
  });

  listen(byId<HTMLButtonElement>('reset-preview'), 'click', () => {
    callbacks.resetSimulation();
    callbacks.notify('Đã khởi tạo lại mô phỏng.');
  });

  listen(byId<HTMLButtonElement>('export-preset'), 'click', () => {
    try {
      downloadPresetDocument(callbacks.getPresetDocument());
      callbacks.notify('Đã xuất preset JSON.');
    } catch (error) {
      callbacks.notify(error instanceof Error ? error.message : 'Không thể xuất preset.', 'error');
    }
  });

  listen(byId<HTMLButtonElement>('import-preset'), 'click', () => {
    byId<HTMLInputElement>('preset-file').click();
  });

  listen(byId<HTMLInputElement>('preset-file'), 'change', async (event) => {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const generation = ++importGeneration;
    const isCurrent = (): boolean => !disposed && generation === importGeneration;
    // Capture first, clear synchronously: repeat selection works and an older
    // completion never clears the input belonging to a newer selection.
    input.value = '';
    try {
      if (file.size > 1_000_000) throw new Error('Tệp preset vượt quá giới hạn 1 MB.');
      const text = await file.text();
      if (!isCurrent()) return;
      const next = parsePresetDocument(text);
      callbacks.importPresetDocument(next);
      if (isCurrent()) callbacks.notify('Đã nhập preset hợp lệ.');
    } catch (error) {
      if (isCurrent()) callbacks.notify(error instanceof Error ? error.message : 'Không thể đọc preset.', 'error');
    }
  });

  listen(byId<HTMLButtonElement>('restore-defaults'), 'click', () => {
    invalidateImport();
    callbacks.restoreDefaults();
    callbacks.notify('Đã khôi phục cấu hình mặc định.');
  });

  return () => {
    if (disposed) return;
    disposed = true;
    invalidateImport();
    disposers.forEach((dispose) => dispose());
  };
}
