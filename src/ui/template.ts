import { rangeField, visualFields } from './controls/fields.ts';

const icons = {
  theater: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
  hud: '<path d="M3 5h18v14H3zM3 9h18M7 15h4"/>',
  inspector: '<path d="M3 4h18v16H3zM14 4v16m3-12h1m-1 4h1"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 5 0c0 2-2.5 2-2.5 4m0 3h.01"/>',
} as const;

function icon(name: keyof typeof icons): string {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">${icons[name]}</svg>`;
}

export function createLabMarkup(): string {
  return `
    <main class="lab-shell" id="lab-shell" data-runtime-phase="unsupported">
      <div class="studio-viewport">
        <canvas id="preview-canvas" aria-label="Vùng hiển thị mô phỏng particle">Renderer chưa được kết nối.</canvas>
      </div>
      <div class="studio-hud" id="studio-hud">
        <header class="studio-header">
          <div class="studio-brand studio-surface">
            <h1>GPU Particle Lab</h1>
            <div class="studio-state"><span class="status-dot" aria-hidden="true"></span><span id="runtime-phase-label" role="status">UNSUPPORTED</span>
              <strong id="actual-backend" aria-describedby="backend-detail">Không khả dụng</strong>
              <span id="backend-detail" class="visually-hidden"></span>
            </div>
          </div>
          <div class="studio-actions studio-surface" role="group" aria-label="Công cụ Studio">
            <button id="studio-theater" type="button" aria-label="Toàn màn hình" title="Toàn màn hình (F)" aria-keyshortcuts="F" aria-pressed="false">${icon('theater')}</button>
            <button id="studio-hide-hud" type="button" aria-label="Ẩn HUD" title="Ẩn HUD (H)" aria-keyshortcuts="H">${icon('hud')}</button>
            <button id="studio-inspector-toggle" type="button" aria-label="Inspector" title="Inspector ([ / ])" aria-expanded="false" aria-controls="studio-inspector">${icon('inspector')}<span class="toolbar-label">Inspector</span></button>
            <button id="studio-shortcuts" type="button" aria-label="Phím tắt" title="Phím tắt (?)" aria-haspopup="dialog">${icon('help')}</button>
          </div>
        </header>

        <section class="runtime-notice studio-surface" id="runtime-notice" data-tone="info" role="status" hidden>
          <strong id="runtime-notice-title"></strong>
          <span id="runtime-notice-message"></span>
        </section>

        <section class="studio-telemetry studio-surface" aria-label="Số liệu mô phỏng">
          <div class="metric"><div><span>FPS</span><strong id="runtime-fps" aria-describedby="runtime-fps-detail">—</strong></div>
            <svg viewBox="0 0 96 22" preserveAspectRatio="none" aria-hidden="true"><path id="fps-history"></path></svg>
            <small id="runtime-fps-detail">Chưa có số liệu.</small>
          </div>
          <div class="metric"><div><span>GPU Compute</span><strong id="gpu-timing" aria-describedby="gpu-timing-detail">Không khả dụng</strong></div>
            <svg viewBox="0 0 96 22" preserveAspectRatio="none" aria-hidden="true"><path id="gpu-history"></path></svg>
            <small id="gpu-timing-detail">Chờ tích hợp.</small>
          </div>
        </section>

        <div class="studio-dock studio-surface">
          <span id="scene-mode" class="visually-hidden">ATTRACTOR FIELD</span>
          <div class="mode-switch" role="group" aria-label="Simulation mode">
            <button class="mode-btn active" id="mode-attractor" data-runtime-control type="button" aria-pressed="true" aria-keyshortcuts="1">Attractor</button>
            <button class="mode-btn" id="mode-vortex" data-runtime-control type="button" aria-pressed="false" aria-keyshortcuts="2">Vortex</button>
          </div>
          <div class="playback" role="group" aria-label="Điều khiển mô phỏng">
            <button id="toggle-preview" data-runtime-control type="button" aria-label="Tạm dừng xem trước" title="Phát / tạm dừng (Space)" aria-keyshortcuts="Space">Ⅱ</button>
            <button id="reset-preview" data-runtime-control type="button" aria-label="Khởi tạo lại xem trước" title="Khởi tạo lại (R)" aria-keyshortcuts="R">Reset</button>
          </div>
        </div>

        <aside id="studio-inspector" class="settings studio-surface" aria-label="Bảng điều khiển particle" hidden>
          <div class="settings-head"><h2>Inspector</h2><button id="studio-inspector-close" type="button" aria-label="Đóng Inspector">×</button></div>
          <div class="studio-tabs" role="tablist" aria-label="Inspector">
            <button id="studio-tab-sim" type="button" role="tab" aria-selected="true" aria-controls="studio-panel-sim">Sim</button>
            <button id="studio-tab-visual" type="button" role="tab" aria-selected="false" aria-controls="studio-panel-visual" tabindex="-1">Visual &amp; Camera</button>
            <button id="studio-tab-presets" type="button" role="tab" aria-selected="false" aria-controls="studio-panel-presets" tabindex="-1">Presets</button>
          </div>
          <div class="panel-scroll">
            <div id="studio-panel-sim" role="tabpanel" aria-labelledby="studio-tab-sim">
              <section class="control-section">
                <h3>Simulation</h3>
                <p class="field-hint visually-hidden" id="mode-description"></p>
                ${rangeField('particle-count', 'Particle count', {minimum: 1000, maximum: 500000, multipleOf: 1})}
                ${rangeField('speed', 'Velocity / Speed', {minimum: 0.1, maximum: 3, multipleOf: 0.001})}
                ${rangeField('particle-size', 'Particle size', {minimum: 1, maximum: 8, multipleOf: 0.001})}
                ${rangeField('strength', '<span id="strength-label">Attractor strength</span>', {minimum: 0.2, maximum: 4, multipleOf: 0.001})}
                <label for="particle-color" class="field-label color-label"><span>Particle color</span><span class="color-row"><input id="particle-color" data-runtime-control type="color" value="#6ce6ff"><output id="particle-color-value" for="particle-color"></output></span></label>
              </section>
              <section class="control-section">
                <h3>Renderer</h3>
                <label for="backend" class="field-label">Backend được yêu cầu</label>
                <select id="backend"><option value="auto">Auto (ưu tiên WebGPU)</option><option value="webgpu">WebGPU</option><option value="webgl2">WebGL2</option></select>
                <button id="apply-backend" type="button" class="button secondary" disabled>Áp dụng backend</button>
                <p class="field-hint">Đổi backend giữ cấu hình và khởi tạo lại mô phỏng.</p>
              </section>
            </div>

            <div id="studio-panel-visual" role="tabpanel" aria-labelledby="studio-tab-visual" hidden>
              <section class="control-section">
                <h3>Rendering</h3>
                <label class="field-label color-label" for="background-color">Background color <input id="background-color" type="color"></label>
                <label class="field-label color-label" for="visual-particle-color">Particle color <input id="visual-particle-color" type="color"></label>
                ${rangeField('opacity', 'Opacity', visualFields.opacity, false)}
                <label class="check-field"><input id="additive-blend" type="checkbox"> Additive blend</label>
              </section>
              <section class="control-section">
                <h3>Camera</h3>
                <label class="check-field"><input id="camera-enabled" type="checkbox"> Bật điều khiển camera</label>
                <label class="check-field"><input id="camera-auto-rotate" type="checkbox"> Tự động xoay</label>
                ${rangeField('camera-distance', 'Camera distance', visualFields.distance, false)}
                <p class="field-hint">Camera presets, Studio FX và PNG đang chờ renderer hỗ trợ.</p>
              </section>
            </div>

            <div id="studio-panel-presets" role="tabpanel" aria-labelledby="studio-tab-presets" hidden>
              <section class="control-section">
                <h3>Showcase</h3>
                <div id="gallery-list" class="gallery-list"></div>
              </section>
              <section class="control-section">
                <h3>Preset JSON</h3>
                <div class="preset-actions"><button type="button" id="export-preset" class="button primary">Export JSON</button><button type="button" id="import-preset" class="button secondary">Import</button></div>
                <input type="file" id="preset-file" accept=".json,application/json" hidden>
                <button type="button" id="restore-defaults" class="button">Khôi phục mặc định</button>
              </section>
            </div>
          </div>
        </aside>
      </div>
      <button id="studio-show-hud" class="studio-show-hud studio-surface" type="button" aria-keyshortcuts="H" hidden>${icon('hud')} Hiện HUD</button>
      <dialog id="studio-help-dialog" aria-labelledby="studio-help-title">
        <div class="settings-head"><h2 id="studio-help-title">Phím tắt Studio</h2><form method="dialog"><button aria-label="Đóng trợ giúp" autofocus>×</button></form></div>
        <dl>
          <dt><kbd>Space</kbd></dt><dd>Phát / tạm dừng</dd>
          <dt><kbd>R</kbd></dt><dd>Khởi tạo lại</dd>
          <dt><kbd>F</kbd></dt><dd>Toàn màn hình / Theater</dd>
          <dt><kbd>H</kbd></dt><dd>Ẩn / hiện HUD</dd>
          <dt><kbd>1</kbd> <kbd>2</kbd></dt><dd>Attractor / Vortex</dd>
          <dt><kbd>[</kbd> <kbd>]</kbd></dt><dd>Mở Inspector / đổi tab</dd>
          <dt><kbd>?</kbd></dt><dd>Trợ giúp</dd>
        </dl>
      </dialog>
      <div id="toast" role="status" aria-live="polite" class="toast" hidden></div>
    </main>`;
}
