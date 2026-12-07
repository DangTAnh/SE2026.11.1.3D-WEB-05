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
  bloomEnabled: false, bloomStrength: 1, bloomRadius: 0.4, bloomThreshold: 0.1,
  trailsEnabled: false, trailsDamping: 0.92, colorMode: 'solid',
};

const bloom = ['bloomEnabled', 'bloomStrength', 'bloomRadius', 'bloomThreshold'] as const;
const trails = ['trailsEnabled', 'trailsDamping'] as const;

interface VisualCapabilities {
  bloom: boolean;
  trails: boolean;
  colorModes: readonly ColorMode[];
  cameraPresets: readonly CameraPreset[];
  pngCapture: boolean;
}

interface CapturedPng {
  bytes: Uint8Array;
  width: number;
  height: number;
}

interface VisualTestPort {
  readonly actual: 'webgpu' | 'webgl2';
  applyVisualEffects?(effects: Readonly<VisualState>): void;
  setCameraPreset?(preset: CameraPreset): void;
  capturePng?(): Promise<CapturedPng>;
  getVisualCapabilities(): VisualCapabilities;
}

const unavailable: VisualCapabilities = {
  bloom: false, trails: false, colorModes: [], cameraPresets: [], pngCapture: false,
};
const captureCancelled = 'CaptureCancelledError';

function validatePng({ bytes, width, height }: CapturedPng) {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 33 || !signature.every((value, index) => bytes[index] === value)) {
    throw new Error('Invalid PNG signature or header.');
  }
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (header.getUint32(8) !== 13 || header.getUint32(12) !== 0x49484452 ||
      width <= 0 || height <= 0 || header.getUint32(16) !== width || header.getUint32(20) !== height) {
    throw new Error('Invalid PNG dimensions.');
  }
}

export function bindVisualPrototype(panel: HTMLElement) {
  panel.insertAdjacentHTML('beforeend', `
    <section class="control-section" aria-label="Hiệu ứng và PNG thử nghiệm">
      <h3>Hiệu ứng thử nghiệm</h3>
      <p class="field-hint">Fake port. Không áp dụng hiệu ứng GPU.</p>
      <label class="check-field"><input type="checkbox" name="bloomEnabled"> Bật Bloom</label>
      <label class="field-label">Cường độ Bloom <input type="number" name="bloomStrength" min="0" max="3" step="0.05"></label>
      <label class="field-label">Bán kính Bloom <input type="number" name="bloomRadius" min="0" max="1" step="0.01"></label>
      <label class="field-label">Ngưỡng Bloom <input type="number" name="bloomThreshold" min="0" max="1" step="0.01"></label>
      <label class="check-field"><input type="checkbox" name="trailsEnabled"> Bật vệt chuyển động</label>
      <label class="field-label">Độ lưu vệt <input type="number" name="trailsDamping" min="0.80" max="0.98" step="0.01"></label>
      <label class="field-label">Chế độ màu <select name="colorMode">
        <option value="solid">Màu cố định</option><option value="velocity">Vận tốc</option><option value="age">Tuổi hạt</option>
      </select></label>
      <label class="field-label">Góc máy đặt sẵn <select name="cameraPreset">
        <option value="orbit">Orbit</option><option value="top">Top</option>
        <option value="side">Side</option><option value="closeup">Close-up</option>
      </select></label>
      <p class="field-hint" id="prototype-visual-state"></p>
      <button type="button" id="prototype-png">Xuất PNG thử nghiệm</button>
      <p role="status" id="prototype-feedback"></p>
    </section>`);
  const get = <T extends HTMLElement>(name: string): T => panel.querySelector<T>(`[name="${name}"]`)!;
  const capture = panel.querySelector<HTMLButtonElement>('#prototype-png')!;
  const feedback = panel.querySelector<HTMLElement>('#prototype-feedback')!;
  const summary = panel.querySelector<HTMLElement>('#prototype-visual-state')!;
  const color = get<HTMLSelectElement>('colorMode');
  const camera = get<HTMLSelectElement>('cameraPreset');
  let active: VisualTestPort | null = null;
  let capabilities = unavailable;
  let generation = 0;
  let capturePending = false;
  let effects = { ...defaults };
  let cameraPreset: CameraPreset = 'orbit';

  function forBackend(support: VisualCapabilities, state: VisualState): VisualState {
    return {
      bloomEnabled: support.bloom && state.bloomEnabled,
      bloomStrength: support.bloom ? state.bloomStrength : defaults.bloomStrength,
      bloomRadius: support.bloom ? state.bloomRadius : defaults.bloomRadius,
      bloomThreshold: support.bloom ? state.bloomThreshold : defaults.bloomThreshold,
      trailsEnabled: support.trails && state.trailsEnabled,
      trailsDamping: support.trails ? state.trailsDamping : defaults.trailsDamping,
      colorMode: support.colorModes.includes(state.colorMode) ? state.colorMode : support.colorModes[0] ?? defaults.colorMode,
    };
  }

  function effectiveCamera(support: VisualCapabilities, requested: CameraPreset) {
    return support.cameraPresets.includes(requested) ? requested : support.cameraPresets[0];
  }

  function render() {
    const shown = forBackend(capabilities, effects);
    for (const [key, value] of Object.entries(shown)) {
      const field = get<HTMLInputElement | HTMLSelectElement>(key);
      if (typeof value === 'boolean') (field as HTMLInputElement).checked = value;
      else field.value = String(value);
    }
    for (const key of bloom) get<HTMLInputElement>(key).disabled = !capabilities.bloom;
    for (const key of trails) get<HTMLInputElement>(key).disabled = !capabilities.trails;
    const modes = capabilities.colorModes;
    for (const option of color.options) option.disabled = !modes.includes(option.value as ColorMode);
    color.disabled = modes.length === 0;
    for (const option of camera.options) option.disabled = !capabilities.cameraPresets.includes(option.value as CameraPreset);
    const presentedCamera = effectiveCamera(capabilities, cameraPreset);
    camera.disabled = presentedCamera === undefined;
    camera.value = presentedCamera ?? 'orbit';
    capture.disabled = !capabilities.pngCapture || capturePending;
    summary.textContent = `${active?.actual ?? 'unavailable'} · Yêu cầu: Bloom ${effects.bloomEnabled ? 'bật' : 'tắt'}, Trails ${effects.trailsEnabled ? 'bật' : 'tắt'}, ${effects.colorMode}, ${cameraPreset}. Đang áp dụng: Bloom ${shown.bloomEnabled ? 'bật' : 'tắt'}, Trails ${shown.trailsEnabled ? 'bật' : 'tắt'}, ${modes.length ? shown.colorMode : '—'}, ${presentedCamera ?? '—'}.`;
  }

  function connect(next: VisualTestPort | null) {
    const support = next?.getVisualCapabilities() ?? unavailable;
    try {
      if (support.bloom || support.trails || support.colorModes.length) {
        next?.applyVisualEffects?.(forBackend(support, effects));
      }
      const preset = effectiveCamera(support, cameraPreset);
      if (preset) next?.setCameraPreset?.(preset);
    } catch {
      feedback.textContent = 'Không thể đồng bộ góc máy hoặc hiệu ứng.';
      return;
    }
    generation++;
    capturePending = false;
    active = next;
    capabilities = support;
    feedback.textContent = 'Đã cập nhật khả năng của backend thử nghiệm.';
    render();
  }

  function commit(next: VisualState) {
    try {
      if (!active?.applyVisualEffects) return;
      active.applyVisualEffects(forBackend(capabilities, next));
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
    if (capabilities.colorModes.includes(colorMode)) commit({ ...effects, colorMode });
  });
  camera.addEventListener('change', () => {
    try {
      if (!active?.setCameraPreset) return;
      const next = camera.value as CameraPreset;
      if (!capabilities.cameraPresets.includes(next)) return;
      active.setCameraPreset(next);
      cameraPreset = next;
      feedback.textContent = '';
    } catch {
      feedback.textContent = 'Không thể đổi góc máy. Đã giữ giá trị trước.';
    }
    render();
  });
  document.querySelector('#restore-defaults')?.addEventListener('click', () => {
    effects = { ...defaults };
    cameraPreset = 'orbit';
    connect(active);
  });
  capture.addEventListener('click', async () => {
    if (!capabilities.pngCapture || !active?.capturePng || capturePending) return;
    const captureGeneration = generation;
    capturePending = true;
    render();
    try {
      const png = await active.capturePng();
      if (captureGeneration !== generation) return;
      validatePng(png);
      const url = URL.createObjectURL(new Blob([Uint8Array.from(png.bytes)], { type: 'image/png' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'studio-fake-port.png';
      try { link.click(); } finally { setTimeout(() => URL.revokeObjectURL(url), 0); }
      feedback.textContent = 'Đã nhận PNG thử nghiệm.';
    } catch (error) {
      if (captureGeneration === generation) {
        feedback.textContent = error instanceof Error && error.name === captureCancelled
          ? 'Đã hủy yêu cầu PNG thử nghiệm.'
          : 'Không thể xuất PNG thử nghiệm.';
      }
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
  let pending: { resolve: (data: CapturedPng) => void; reject: (error: Error) => void } | null = null;
  let support = unavailable;
  let port: VisualTestPort | null = null;
  let captureRequests = 0;
  const full: VisualCapabilities = {
    bloom: true, trails: true, colorModes: ['solid', 'velocity', 'age'],
    cameraPresets: ['orbit', 'top', 'side', 'closeup'], pngCapture: true,
  };
  const limited: VisualCapabilities = {
    bloom: false, trails: false, colorModes: ['solid'], cameraPresets: ['orbit'], pngCapture: false,
  };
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
    captureRequests: () => captureRequests,
    setBackend: (backend: 'full' | 'fallback' | 'limited' | 'unavailable') => {
      support = backend === 'full' ? full : limited;
      port = backend === 'unavailable' ? null : {
        actual: backend === 'fallback' ? 'webgl2' : 'webgpu',
        applyVisualEffects, setCameraPreset, getVisualCapabilities: () => support,
        capturePng: () => new Promise<CapturedPng>((resolve, reject) => {
          captureRequests++;
          pending = { resolve, reject };
        }),
      };
      prototype.connect(port);
    },
    downgradeCurrent: () => {
      support = limited;
      prototype.connect(port);
    },
    finishCapture: async (outcome: 'success' | 'failure' | 'cancel' | 'bad-dimensions' | 'bad-signature' = 'success') => {
      const request = pending;
      pending = null;
      if (!request) throw new Error('No capture is pending.');
      if (outcome === 'failure' || outcome === 'cancel') {
        const error = new Error('private capture error');
        if (outcome === 'cancel') error.name = captureCancelled;
        request.reject(error);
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
      if (!blob) {
        request.reject(new Error('Fixture encoding failed.'));
        return;
      }
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (outcome === 'bad-signature') bytes[0] = 0;
      request.resolve({ bytes, width: outcome === 'bad-dimensions' ? 3 : 2, height: 1 });
    },
  };
}
