import type { RendererPort } from '../../core/renderer/RendererPort.ts';
import {
  CAMERA_PRESETS, DEFAULT_CAMERA_PRESET, DEFAULT_VISUAL_EFFECTS, EMPTY_VISUAL_CAPABILITIES,
  FrameCaptureError, VISUAL_EFFECT_RANGES,
  type CameraPreset, type ColorMode, type FrameCapture, type VisualEffectsState,
} from '../../core/types/visual.ts';
import { byId } from '../dom.ts';

const bloomFields = {
  bloomStrength: 'Cường độ Bloom', bloomRadius: 'Bán kính Bloom', bloomThreshold: 'Ngưỡng Bloom',
} as const;
const colorLabels = { solid: 'Màu cố định', velocity: 'Vận tốc', age: 'Tuổi hạt' } satisfies Record<ColorMode, string>;
const cameraLabels = { orbit: 'Orbit', top: 'Top', side: 'Side', closeup: 'Close-up' } satisfies Record<CameraPreset, string>;
const unavailable = 'Backend hiện tại chưa hỗ trợ.';

function numberField(name: keyof typeof VISUAL_EFFECT_RANGES, label: string): string {
  const { min, max, step } = VISUAL_EFFECT_RANGES[name];
  return `<label class="field-label" for="${name}">${label}</label>
    <input class="preset-parameter" id="${name}" name="${name}" type="number" inputmode="decimal"
      min="${min}" max="${max}" step="${step}" required disabled>`;
}

export function visualEffectsMarkup(): string {
  return `<section class="control-section" aria-labelledby="studio-effects-heading">
    <h3 id="studio-effects-heading">Hiệu ứng</h3>
    <label class="check-field"><input type="checkbox" id="bloomEnabled" name="bloomEnabled" disabled> Bật Bloom</label>
    ${Object.entries(bloomFields).map(([name, label]) => numberField(name as keyof typeof bloomFields, label)).join('')}
    <label class="check-field"><input type="checkbox" id="trailsEnabled" name="trailsEnabled" disabled> Bật vệt chuyển động</label>
    ${numberField('trailsDamping', 'Độ lưu vệt')}
    <label class="field-label" for="studio-color-mode">Chế độ màu</label>
    <select id="studio-color-mode" name="colorMode" disabled>
      ${Object.entries(colorLabels).map(([mode, label]) => `<option value="${mode}">${label}</option>`).join('')}
    </select>
    <p class="field-hint" id="studio-visual-state"></p>
  </section>`;
}

export function cameraPresetMarkup(): string {
  return `<select id="studio-camera-preset" name="cameraPreset" aria-label="Góc máy đặt sẵn" aria-describedby="studio-visual-state" disabled>
    ${CAMERA_PRESETS.map(preset => `<option value="${preset}">${cameraLabels[preset]}</option>`).join('')}
  </select>`;
}

function pngBlob({ bytes, width, height }: FrameCapture): Blob {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 33 || !signature.every((byte, i) => byte === bytes[i])) throw new Error('Invalid PNG header');
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (header.getUint32(8) !== 13 || header.getUint32(12) !== 0x49484452 ||
      width <= 0 || height <= 0 || header.getUint32(16) !== width || header.getUint32(20) !== height) {
    throw new Error('Invalid PNG size');
  }
  return new Blob([Uint8Array.from(bytes)], { type: 'image/png' });
}

export function bindVisualControls(
  root: HTMLElement,
  port: RendererPort | undefined,
  notify: (message: string, tone?: 'info' | 'error') => void,
) {
  const capture = byId<HTMLButtonElement>('studio-png');
  const camera = byId<HTMLSelectElement>('studio-camera-preset');
  const color = byId<HTMLSelectElement>('studio-color-mode');
  const state = byId('studio-visual-state');
  const listener = new AbortController();
  const options = { signal: listener.signal };
  let desired: VisualEffectsState = { ...DEFAULT_VISUAL_EFFECTS };
  let preset = DEFAULT_CAMERA_PRESET;
  let captureToken: symbol | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let backend: ReturnType<RendererPort['getStatus']>['actual'] = 'unavailable';
  let capabilityKey = '';
  let capabilities = EMPTY_VISUAL_CAPABILITIES;

  const readCanvas = () => root.querySelector<HTMLCanvasElement>('#preview-canvas');
  const supportsPng = () => capabilities.pngCapture && !!port?.capturePng;
  const effectsSupported = () => typeof port?.applyVisualEffects === 'function';
  function render() {
    const bloom = effectsSupported() && capabilities.bloom;
    const trails = effectsSupported() && capabilities.trails;
    for (const [name, enabled] of Object.entries({
      bloomEnabled: bloom, bloomStrength: bloom, bloomRadius: bloom, bloomThreshold: bloom,
      trailsEnabled: trails, trailsDamping: trails,
    })) {
      const input = byId<HTMLInputElement>(name);
      const key = name as Exclude<keyof VisualEffectsState, 'colorMode'>;
      const value = desired[key];
      if (typeof value === 'boolean') input.checked = value;
      else input.value = String(value);
      input.disabled = !enabled;
    }
    const modes = effectsSupported() ? capabilities.colorModes : [];
    for (const option of color.options) option.disabled = !modes.includes(option.value as ColorMode);
    color.disabled = modes.length === 0;
    color.value = desired.colorMode;
    const views = port?.setCameraPreset ? capabilities.cameraPresets : [];
    for (const option of camera.options) option.disabled = !views.includes(option.value as CameraPreset);
    camera.disabled = views.length === 0;
    camera.value = preset;
    camera.title = views.includes(preset) ? 'Góc máy đặt sẵn' : unavailable;
    capture.disabled = !supportsPng();
    capture.title = captureToken ? 'Đang tạo PNG…' : supportsPng() ? 'Xuất PNG' : unavailable;
    // Keep focus on the button during capture. The click handler guards repeat requests.
    if (captureToken) {
      capture.setAttribute('aria-busy', 'true');
      capture.setAttribute('aria-disabled', 'true');
    } else {
      capture.removeAttribute('aria-busy');
      capture.removeAttribute('aria-disabled');
    }

    const missing = [
      !bloom && 'Bloom', !trails && 'vệt chuyển động',
      !modes.includes(desired.colorMode) && colorLabels[desired.colorMode],
      !views.includes(preset) && cameraLabels[preset], !supportsPng() && 'PNG',
    ].filter(Boolean);
    const description = missing.length
      ? `Backend chưa hỗ trợ: ${missing.join(', ')}. Lựa chọn được lưu cho backend hỗ trợ.`
      : '';
    if (state.textContent !== description) state.textContent = description;
  }

  function refresh(actual: typeof backend = 'unavailable') {
    const visibleCanvas = readCanvas();
    const reported = actual === 'unavailable' ? EMPTY_VISUAL_CAPABILITIES
      : port?.getVisualCapabilities?.() ?? EMPTY_VISUAL_CAPABILITIES;
    const key = JSON.stringify(reported);
    if (actual === backend && canvas === visibleCanvas && capabilityKey === key) return;
    if (actual !== backend || canvas !== visibleCanvas || !reported.pngCapture) captureToken = null;
    backend = actual;
    canvas = visibleCanvas;
    capabilities = reported;
    capabilityKey = key;
    render();
  }

  function applyEffects(next: VisualEffectsState) {
    try {
      port?.applyVisualEffects?.(next);
      desired = next;
    } catch {
      notify('Không thể áp dụng hiệu ứng. Giá trị trước đó vẫn được giữ.', 'error');
    }
  }

  function applyCamera(next: CameraPreset) {
    try {
      port?.setCameraPreset?.(next);
      preset = next;
    } catch {
      notify('Không thể đổi góc máy. Lựa chọn trước đó vẫn được giữ.', 'error');
    }
  }

  for (const name of ['bloomEnabled', 'trailsEnabled'] as const) {
    const input = byId<HTMLInputElement>(name);
    input.addEventListener('change', () => {
      if (!input.disabled) applyEffects({ ...desired, [name]: input.checked });
      render();
    }, options);
  }
  for (const name of Object.keys(VISUAL_EFFECT_RANGES) as (keyof typeof VISUAL_EFFECT_RANGES)[]) {
    const input = byId<HTMLInputElement>(name);
    input.addEventListener('change', () => {
      if (input.disabled) return;
      const value = input.valueAsNumber;
      if (input.validity.valid && Number.isFinite(value)) applyEffects({ ...desired, [name]: value });
      else notify('Giá trị hiệu ứng nằm ngoài phạm vi hoặc sai bước.', 'error');
      render();
    }, options);
  }
  color.addEventListener('change', () => {
    const colorMode = color.value as ColorMode;
    if (!color.disabled && capabilities.colorModes.includes(colorMode)) applyEffects({ ...desired, colorMode });
    render();
  }, options);
  camera.addEventListener('change', () => {
    const next = camera.value as CameraPreset;
    if (!camera.disabled && capabilities.cameraPresets.includes(next)) applyCamera(next);
    render();
  }, options);
  capture.addEventListener('click', async () => {
    if (captureToken || capture.disabled || !port?.capturePng) return;
    const token = Symbol();
    const originCanvas = readCanvas();
    captureToken = token;
    render();
    notify('Đang tạo PNG…', 'info');
    try {
      const frame = await port.capturePng();
      if (captureToken !== token || readCanvas() !== originCanvas) return;
      const url = URL.createObjectURL(pngBlob(frame));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'particle-studio.png';
      try {
        document.body.append(link);
        link.click();
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      notify('Đã xuất PNG.', 'info');
    } catch (error) {
      if (captureToken !== token || readCanvas() !== originCanvas) return;
      const reason = error instanceof FrameCaptureError ? error.reason : null;
      if (reason === 'cancelled') notify('Đã hủy yêu cầu PNG.', 'info');
      else if (reason === 'unsupported') notify('Backend hiện tại chưa hỗ trợ xuất PNG.', 'error');
      else if (reason === 'unavailable') notify('Chưa có khung hình để xuất PNG.', 'error');
      else notify('Không thể xuất PNG.', 'error');
    } finally {
      if (captureToken === token) {
        captureToken = null;
        render();
      }
    }
  }, options);

  render();
  return {
    refresh,
    restoreDefaults() {
      applyEffects({ ...DEFAULT_VISUAL_EFFECTS });
      applyCamera(DEFAULT_CAMERA_PRESET);
      render();
    },
    dispose() {
      captureToken = null;
      capabilities = EMPTY_VISUAL_CAPABILITIES;
      render();
      listener.abort();
    },
  };
}
