type ColorMode = 'solid' | 'velocity' | 'age';
type CameraPreset = 'orbit' | 'top' | 'side' | 'closeup';

// Fixture-only shapes and placeholders for the open #135 and #137 decisions.
interface VisualState {
  bloomEnabled: boolean;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  trailsEnabled: boolean;
  trailsDamping: number;
  colorMode: ColorMode;
}

const defaults: VisualState = {
  bloomEnabled: false, bloomStrength: 1, bloomRadius: 0.5, bloomThreshold: 0.8,
  trailsEnabled: false, trailsDamping: 0.9, colorMode: 'solid',
};

const bloom = ['bloomEnabled', 'bloomStrength', 'bloomRadius', 'bloomThreshold'] as const;
const trails = ['trailsEnabled', 'trailsDamping'] as const;

interface VisualTestPort {
  applyVisualEffects?(effects: Readonly<VisualState>): void;
  setCameraPreset?(preset: CameraPreset): void;
  capturePng?(): Promise<Blob>;
  capabilities: { bloom: boolean; trails: boolean; colorModes: readonly ColorMode[] };
}

export function bindVisualPrototype(panel: HTMLElement) {
  panel.insertAdjacentHTML('beforeend', `
    <section class="control-section" aria-label="Hiệu ứng và PNG thử nghiệm">
      <h3>Hiệu ứng thử nghiệm</h3>
      <p class="field-hint">Fake port. Không áp dụng hiệu ứng GPU.</p>
      <label class="check-field"><input type="checkbox" name="bloomEnabled"> Bật Bloom</label>
      <label class="field-label">Cường độ Bloom <input type="number" name="bloomStrength" min="0" max="3" step="0.1"></label>
      <label class="field-label">Bán kính Bloom <input type="number" name="bloomRadius" min="0" max="1" step="0.01"></label>
      <label class="field-label">Ngưỡng Bloom <input type="number" name="bloomThreshold" min="0" max="1" step="0.01"></label>
      <label class="check-field"><input type="checkbox" name="trailsEnabled"> Bật vệt chuyển động</label>
      <label class="field-label">Độ lưu vệt <input type="number" name="trailsDamping" min="0" max="1" step="0.01"></label>
      <label class="field-label">Chế độ màu <select name="colorMode">
        <option value="solid">Màu cố định</option><option value="velocity">Vận tốc</option><option value="age">Tuổi hạt</option>
      </select></label>
      <label class="field-label">Góc máy đặt sẵn <select name="cameraPreset">
        <option value="orbit">Orbit</option><option value="top">Top</option>
        <option value="side">Side</option><option value="closeup">Close-up</option>
      </select></label>
      <button type="button" id="prototype-png">Xuất PNG thử nghiệm</button>
      <p role="status" id="prototype-feedback"></p>
    </section>`);
  const get = <T extends HTMLElement>(name: string): T => panel.querySelector<T>(`[name="${name}"]`)!;
  const capture = panel.querySelector<HTMLButtonElement>('#prototype-png')!;
  const feedback = panel.querySelector<HTMLElement>('#prototype-feedback')!;
  const color = get<HTMLSelectElement>('colorMode');
  const camera = get<HTMLSelectElement>('cameraPreset');
  let active: VisualTestPort | null = null;
  let generation = 0;
  let capturePending = false;
  let effects = { ...defaults };
  let cameraPreset: CameraPreset = 'orbit';

  function forBackend(next: VisualTestPort, state: VisualState): VisualState {
    return {
      bloomEnabled: next.capabilities.bloom && state.bloomEnabled,
      bloomStrength: next.capabilities.bloom ? state.bloomStrength : defaults.bloomStrength,
      bloomRadius: next.capabilities.bloom ? state.bloomRadius : defaults.bloomRadius,
      bloomThreshold: next.capabilities.bloom ? state.bloomThreshold : defaults.bloomThreshold,
      trailsEnabled: next.capabilities.trails && state.trailsEnabled,
      trailsDamping: next.capabilities.trails ? state.trailsDamping : defaults.trailsDamping,
      colorMode: next.capabilities.colorModes.includes(state.colorMode) ? state.colorMode : 'solid',
    };
  }

  function render() {
    const shown = active ? forBackend(active, effects) : defaults;
    for (const [key, value] of Object.entries(shown)) {
      const field = get<HTMLInputElement | HTMLSelectElement>(key);
      if (typeof value === 'boolean') (field as HTMLInputElement).checked = value;
      else field.value = String(value);
    }
    for (const key of bloom) get<HTMLInputElement>(key).disabled = !active?.applyVisualEffects || !active.capabilities.bloom;
    for (const key of trails) get<HTMLInputElement>(key).disabled = !active?.applyVisualEffects || !active.capabilities.trails;
    const modes = active?.capabilities.colorModes ?? [];
    for (const option of color.options) option.disabled = !modes.includes(option.value as ColorMode);
    color.disabled = !active?.applyVisualEffects || modes.length === 0;
    camera.disabled = !active?.setCameraPreset;
    camera.value = camera.disabled ? 'orbit' : cameraPreset;
    capture.disabled = !active?.capturePng || capturePending;
  }

  function connect(next: VisualTestPort | null) {
    try {
      if (next) {
        next.applyVisualEffects?.(forBackend(next, effects));
        next.setCameraPreset?.(cameraPreset);
      }
    } catch {
      feedback.textContent = 'Không thể đồng bộ góc máy hoặc hiệu ứng.';
      return;
    }
    generation++;
    capturePending = false;
    active = next;
    feedback.textContent = 'Đã cập nhật khả năng của backend thử nghiệm.';
    render();
  }

  function commit(next: VisualState) {
    try {
      if (!active?.applyVisualEffects) return;
      active.applyVisualEffects(forBackend(active, next));
      effects = next;
      feedback.textContent = '';
    } catch {
      feedback.textContent = 'Không thể áp dụng hiệu ứng. Đã giữ giá trị trước.';
    }
    render();
  }

  for (const key of [...bloom, ...trails]) {
    const input = get<HTMLInputElement>(key);
    input.addEventListener('change', () => {
      if (input.disabled) return;
      const value = input.type === 'checkbox' ? input.checked : input.valueAsNumber;
      if (!input.validity.valid || (typeof value === 'number' && !Number.isFinite(value))) {
        feedback.textContent = 'Giá trị hiệu ứng nằm ngoài phạm vi thử nghiệm.';
        render();
        return;
      }
      commit({ ...effects, [key]: value });
    });
  }
  color.addEventListener('change', () => {
    const colorMode = color.value as ColorMode;
    if (!color.disabled && active?.capabilities.colorModes.includes(colorMode)) commit({ ...effects, colorMode });
  });
  camera.addEventListener('change', () => {
    try {
      if (!active?.setCameraPreset) return;
      const next = camera.value as CameraPreset;
      active.setCameraPreset(next);
      cameraPreset = next;
      feedback.textContent = '';
    } catch {
      feedback.textContent = 'Không thể đổi góc máy. Đã giữ giá trị trước.';
    }
    render();
  });
  capture.addEventListener('click', async () => {
    if (!active?.capturePng || capturePending) return;
    const captureGeneration = generation;
    capturePending = true;
    render();
    try {
      const png = await active.capturePng();
      if (captureGeneration !== generation) return;
      const url = URL.createObjectURL(png);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'studio-fake-port.png';
      try { link.click(); } finally { setTimeout(() => URL.revokeObjectURL(url), 0); }
      feedback.textContent = 'Đã nhận PNG thử nghiệm.';
    } catch {
      if (captureGeneration === generation) feedback.textContent = 'Không thể xuất PNG thử nghiệm.';
    } finally {
      if (captureGeneration === generation) {
        capturePending = false;
        render();
      }
    }
  });

  render();
  return { connect };
}

export function installVisualFixture(panel: HTMLElement) {
  const prototype = bindVisualPrototype(panel);
  const calls: (VisualState | CameraPreset)[] = [];
  let reject = false;
  let pending: { resolve: (data: Blob) => void; reject: (error: Error) => void } | null = null;
  const applyVisualEffects = (fx: Readonly<VisualState>) => {
    if (reject) throw new Error('private fake renderer error');
    calls.push({ ...fx });
  };
  const setCameraPreset = (preset: CameraPreset) => {
    if (reject) throw new Error('private fake renderer error');
    calls.push(preset);
  };

  return {
    calls,
    rejectUpdates: (next: boolean) => { reject = next; },
    setBackend: (backend: 'full' | 'fallback' | 'unavailable') => {
      if (backend === 'unavailable') prototype.connect(null);
      else if (backend === 'fallback') prototype.connect({
        applyVisualEffects, setCameraPreset, capabilities: { bloom: false, trails: false, colorModes: ['solid'] },
      });
      else prototype.connect({
        applyVisualEffects, setCameraPreset,
        capabilities: { bloom: true, trails: true, colorModes: ['solid', 'velocity', 'age'] },
        capturePng: () => new Promise<Blob>((resolve, reject) => { pending = { resolve, reject }; }),
      });
    },
    finishCapture: async (fail = false) => {
      const request = pending;
      pending = null;
      if (!request) throw new Error('No capture is pending.');
      if (fail) {
        request.reject(new Error('private capture error'));
        return;
      }
      const canvas = document.createElement('canvas');
      canvas.width = 2;
      canvas.height = 1;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#ff0000';
      context.fillRect(0, 0, 1, 1);
      context.fillStyle = '#0000ff';
      context.fillRect(1, 0, 1, 1);
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
      if (blob) request.resolve(blob);
      else request.reject(new Error('Fixture encoding failed.'));
    },
  };
}
