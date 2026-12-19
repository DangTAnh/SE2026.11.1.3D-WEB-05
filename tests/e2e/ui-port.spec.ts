import { fitSoftwareRuntimeViewport, openStudioTab } from '../support/studioNavigation.ts';
import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { cloneConfig, DEFAULT_CONFIG, parsePresetDocument } from '../../src/presets/preset.ts';
import { DEFAULT_CAMERA_PRESET, DEFAULT_VISUAL_EFFECTS } from '../../src/core/types/visual.ts';

const fixturePage = '/tests/e2e/fixtures/renderer-port.html';

test('production ignores the removed UI state query and reports the initialized backend', async ({ page }) => {
  // v2 initializes 65536 real particles; allow software-rendered startup.
  test.setTimeout(90_000);
  await page.goto('/?uiState=ready-webgpu');
  const capabilities = await page.evaluate(async () => {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown | null> } }).gpu;
    const webgpu = gpu ? (await gpu.requestAdapter()) !== null : false;
    const webgl2 = document.createElement('canvas').getContext('webgl2') !== null;
    return { webgpu, webgl2 };
  });
  await expect(page.locator('#lab-shell')).not.toHaveAttribute('data-fixture', 'true');
  await expect(page.locator('#runtime-phase-label')).not.toContainText('UI FIXTURE');
  await expect.poll(async () => page.locator('#actual-backend').textContent(), { timeout: 60_000 })
    .not.toBe('Đang khởi tạo');
  const actual = await page.locator('#actual-backend').textContent();
  if (actual === 'WebGPU') expect(capabilities.webgpu).toBe(true);
  else if (actual?.includes('WebGL2')) expect(capabilities.webgl2).toBe(true);
  else expect(capabilities.webgpu || capabilities.webgl2).toBe(false);
  if (actual === 'Không khả dụng') await expect(page.locator('#mode-vortex')).toBeDisabled();
  else await expect(page.locator('#mode-vortex')).toBeEnabled();
  await expect(page.locator('#export-preset')).toBeEnabled();
  await expect(page.locator('#import-preset')).toBeEnabled();
});

test('webgl=1 forces the WebGL2 backend when available', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/?webgl=1');
  const webgl2Available = await page.evaluate(() =>
    document.createElement('canvas').getContext('webgl2') !== null,
  );
  await expect.poll(async () => page.locator('#actual-backend').textContent(), { timeout: 60_000 })
    .not.toBe('Đang khởi tạo');
  if (webgl2Available) await expect(page.locator('#actual-backend')).toHaveText('WebGL2');
  else await expect(page.locator('#actual-backend')).toHaveText('Không khả dụng');
});
test('each control change applies once; mode resets and particle count rebuilds through the port', async ({ page }) => {
  await page.goto(fixturePage);
  await expect(page.locator('#actual-backend')).toHaveText('WebGPU');
  const initialCalls = await page.evaluate(() => window.uiTest.port.calls);
  expect(initialCalls[0]).toEqual({ type: 'init', target: { width: 800, height: 600, pixelRatio: 1 } });
  expect(initialCalls.filter(c => c.type === 'applyConfig').length).toBe(1);
  await openStudioTab(page, 'sim');
  const cases = [
    { id: '#speed', value: '2.5', expected: { simulation: { speed: 2.5 } } },
    { id: '#particle-size', value: '4', expected: { simulation: { particleSize: 4 } } },
    { id: '#strength', value: '2', expected: { modes: { attractor: { attractorStrength: 2 } } } },
    { id: '#particle-color', value: '#ff8800', expected: { rendering: { particleColor: '#ff8800' } } },
    { id: '#particle-count', value: '32000', expected: { simulation: { particleCount: 32000 } } },
  ];
  for (const change of cases) {
    await page.evaluate(() => { window.uiTest.port.calls.length = 0; });
    await page.locator(change.id).fill(change.value);
    const calls = await page.evaluate(() => window.uiTest.port.calls.filter(c => c.type !== 'getStatus'));
    expect(calls.map(c => c.type)).toEqual(['applyConfig']);
    expect(calls[0]).toMatchObject({ config: change.expected });
  }
  await page.evaluate(() => { window.uiTest.port.calls.length = 0; });
  await page.locator('#mode-vortex').click();
  expect(await page.evaluate(() => window.uiTest.port.calls.filter(c => c.type !== 'getStatus').map(c => c.type)))
    .toEqual(['applyConfig', 'reset']);
  await page.evaluate(() => { window.uiTest.port.calls.length = 0; });
  await openStudioTab(page, 'sim');
  await page.locator('#backend').selectOption('webgl2');
  expect(await page.evaluate(() => window.uiTest.port.calls.filter(c => c.type !== 'getStatus').map(c => c.type)))
    .toEqual(['applyConfig']);
  await expect(page.locator('#actual-backend')).toHaveText('WebGPU');
  await expect(page.locator('#toast')).toContainText('lần khởi tạo renderer tiếp theo');
});

test('pause, resume, reset and defaults use the port; unmount and unload dispose exactly once', async ({ page }) => {
  await page.clock.install();
  await page.goto(fixturePage);
  await page.evaluate(() => { window.uiTest.port.calls.length = 0; });
  await page.locator('#toggle-preview').click();
  await expect(page.locator('#toggle-preview')).toHaveAttribute('aria-label', 'Tiếp tục xem trước');
  await page.locator('#toggle-preview').click();
  await expect(page.locator('#toggle-preview')).toHaveAttribute('aria-label', 'Tạm dừng xem trước');
  await page.locator('#reset-preview').click();
  expect(await page.evaluate(() => window.uiTest.port.calls.filter(c => c.type !== 'getStatus').map(c => c.type)))
    .toEqual(['pause', 'start', 'reset']);

  await openStudioTab(page, 'sim');
  await page.locator('#speed').fill('2.5');
  await page.evaluate(() => { window.uiTest.port.calls.length = 0; });
  await openStudioTab(page, 'presets');
  await page.locator('#restore-defaults').click();
  expect(await page.evaluate(() => window.uiTest.port.calls.filter(c => c.type !== 'getStatus')))
    .toEqual([
      { type: 'applyConfig', config: DEFAULT_CONFIG },
      { type: 'reset' },
      { type: 'applyVisualEffects', fx: DEFAULT_VISUAL_EFFECTS },
      { type: 'setCameraPreset', preset: DEFAULT_CAMERA_PRESET },
    ]);
  await expect(page.locator('#speed-value')).toContainText('1,2');

  await page.evaluate(() => {
    window.dispatchEvent(new Event('beforeunload'));
    window.uiTest.unmount();
    window.dispatchEvent(new Event('beforeunload'));
  });
  const callsAfterDispose = await page.evaluate(() => window.uiTest.port.calls.length);
  expect(await page.evaluate(() => window.uiTest.port.calls.filter(c => c.type === 'dispose').length)).toBe(1);
  await page.locator('#mode-vortex').click();
  // Advance the browser clock to prove polling was removed, without a real delay.
  await page.clock.fastForward(1000);
  expect(await page.evaluate(() => window.uiTest.port.calls.length)).toBe(callsAfterDispose);
});

test('initial apply failure stays disabled across polling until a successful import', async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => { window.initialRendererApplyFailure = true; });
  await page.goto(fixturePage);
  await expect(page.locator('#lab-shell')).toHaveAttribute('data-runtime-phase', 'error');
  await page.clock.fastForward(2000);
  await expect(page.locator('#mode-vortex')).toBeDisabled();
  await expect(page.locator('#lab-shell')).toHaveAttribute('data-runtime-phase', 'error');
  await expect(page.locator('#runtime-notice')).not.toContainText('internal');
  await page.evaluate(() => {
    window.uiTest.port.applyConfig = function(config) { this.calls.push({ type: 'applyConfig', config }); };
  });
  await page.locator('#preset-file').setInputFiles({ name: 'retry.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ schemaVersion: 2, app: '3D-WEB-05', config: cloneConfig(DEFAULT_CONFIG) })) });
  await expect(page.locator('#toast')).toHaveText('Đã nhập preset hợp lệ.');
  await expect(page.locator('#mode-vortex')).toBeEnabled();
});

test('renderer reset errors during import do not expose backend details', async ({ page }) => {
  await page.goto(fixturePage);
  await page.evaluate(() => {
    window.uiTest.port.reset = () => { throw new Error('sensitive backend detail'); };
  });
  await page.locator('#preset-file').setInputFiles({ name: 'preset.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ schemaVersion: 2, app: '3D-WEB-05', config: { ...cloneConfig(DEFAULT_CONFIG), mode: 'vortex' } })) });
  await expect(page.locator('#toast')).toContainText('Không thể khởi tạo lại mô phỏng');
  await expect(page.locator('#toast')).toContainText('Cấu hình đã được áp dụng');
  await expect(page.locator('#toast')).not.toContainText('sensitive');
  await expect(page.locator('#mode-vortex')).toHaveAttribute('aria-pressed', 'true');
});

test('a pending file read cannot apply configuration after unmount', async ({ page }) => {
  await page.goto(fixturePage);
  await page.evaluate((config) => {
    File.prototype.text = () => new Promise<string>(resolve => {
      window.uiTest.finishImport = () => resolve(JSON.stringify({ schemaVersion: 2, app: '3D-WEB-05', config: { ...config, mode: 'vortex' } }));
    });
    window.uiTest.port.calls.length = 0;
  }, cloneConfig(DEFAULT_CONFIG));
  await page.locator('#preset-file').setInputFiles({ name: 'delayed.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await expect.poll(() => page.evaluate(() => Boolean(window.uiTest.finishImport))).toBe(true);
  await page.evaluate(async () => {
    window.uiTest.unmount();
    window.uiTest.finishImport?.();
    await Promise.resolve();
  });
  expect(await page.evaluate(() => window.uiTest.port.calls.filter(c => c.type !== 'getStatus').map(c => c.type)))
    .toEqual(['dispose']);
  await expect(page.locator('#mode-attractor')).toHaveAttribute('aria-pressed', 'true');
});

test('import applies atomically once and invalid imports do not call the port', async ({ page }) => {
  await page.goto(fixturePage);
  const preset = {
    schemaVersion: 2, app: '3D-WEB-05', config: {
      ...cloneConfig(DEFAULT_CONFIG), mode: 'vortex', backendPreference: 'webgl2',
      simulation: { ...DEFAULT_CONFIG.simulation, particleCount: 32000, speed: 2.2, particleSize: 4 },
      rendering: { ...DEFAULT_CONFIG.rendering, particleColor: '#ff8800' },
      modes: { ...cloneConfig(DEFAULT_CONFIG).modes, vortex: { vortexStrength: 2.4, vortexDamping: 0.99 } },
    },
  };
  await page.evaluate(() => { window.uiTest.port.calls.length = 0; });
  await page.locator('#preset-file').setInputFiles({ name: 'valid.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(preset)) });
  await expect(page.locator('#toast')).toHaveText('Đã nhập preset hợp lệ.');
  expect(await page.evaluate(() => window.uiTest.port.calls.filter(c => c.type !== 'getStatus').map(c => c.type)))
    .toEqual(['applyConfig']);
  expect(await page.evaluate(() => window.uiTest.port.calls.find(c => c.type === 'applyConfig')))
    .toMatchObject({ config: preset.config });
  await page.evaluate(() => { window.uiTest.port.calls.length = 0; });
  preset.config.simulation.speed = 99;
  await page.locator('#preset-file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(preset)) });
  await expect(page.locator('#toast')).toContainText('Tốc độ nằm ngoài');
  await expect(page.locator('#speed-value')).toContainText('2,2');
  expect(await page.evaluate(() => window.uiTest.port.calls.filter(c => c.type !== 'getStatus'))).toEqual([]);
  preset.config.simulation.speed = 2.2;
  preset.config.modes.vortex.vortexStrength = 50;
  await page.locator('#preset-file').setInputFiles({ name: 'bad-strength.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(preset)) });
  await expect(page.locator('#toast')).toContainText('0.2–4');
  await expect(page.locator('#strength')).toHaveValue('2.4');
  await expect(page.locator('#strength-value')).toContainText('2,4');
  expect(await page.evaluate(() => window.uiTest.port.calls.filter(c => c.type !== 'getStatus'))).toEqual([]);
});

test('rejected apply preserves the previous UI config and does not reset', async ({ page }) => {
  await page.goto(fixturePage);
  await page.evaluate(() => {
    window.uiTest.port.calls.length = 0;
    window.uiTest.port.applyConfig = () => { throw new Error('sensitive backend detail'); };
  });
  await openStudioTab(page, 'sim');
  await page.locator('#speed').fill('2.5');
  await expect(page.locator('#speed')).toHaveValue('1.2');
  await expect(page.locator('#speed-value')).toContainText('1,2');
  await expect(page.locator('#toast')).toContainText('Không thể cập nhật renderer');
  await expect(page.locator('#toast')).not.toContainText('sensitive');
  expect(await page.evaluate(() => window.uiTest.port.calls.filter(c => c.type !== 'getStatus'))).toEqual([]);
});

test('exact count validates persistent feedback and commits only numeric v2 boundaries', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(fixturePage);
  await openStudioTab(page, 'sim');
  const count = page.locator('#particle-count-exact');
  const feedback = page.locator('#particle-count-error');
  const appliedCounts = () => page.evaluate(() => window.uiTest.port.calls
    .filter(call => call.type === 'applyConfig').map(call => call.config?.simulation.particleCount));
  await expect(count).toHaveValue('65536');

  for (const bad of ['999', '500001', '65536.5', '']) {
    await count.fill(bad);
    await count.press('Enter');
    await count.press('Tab');
    await expect(count).toHaveAttribute('aria-invalid', 'true');
    await expect(feedback).toHaveText('Nhập số hạt nguyên từ 1.000 đến 500.000.');
    expect(await appliedCounts()).toEqual([65536]);
  }
  await page.clock.install();
  await page.clock.fastForward(10_000);
  await expect(feedback).toBeVisible();
  await page.locator('#speed').fill('2');
  await expect(count).toHaveValue('65536');
  await expect(feedback).toBeEmpty();
  await expect(count).not.toHaveAttribute('aria-invalid');

  for (const [raw, value] of [['1000', 1000], ['5e5', 500000], ['65536', 65536]] as const) {
    await count.fill(raw);
    const prior = await appliedCounts();
    await count.press('Enter');
    await expect(count).toBeFocused();
    await count.press('Tab');
    expect(await appliedCounts()).toEqual([...prior, value]);
    await expect(page.locator('#particle-count')).toHaveValue(String(value));
    await expect(count).toHaveValue(String(value));
    await expect(feedback).toBeEmpty();
  }
});

test('exact count follows import and defaults and restores the applied value on rejection', async ({ page }) => {
  await page.goto(fixturePage);
  await openStudioTab(page, 'sim');
  const count = page.locator('#particle-count-exact');
  const feedback = page.locator('#particle-count-error');
  await count.fill('999');
  await count.press('Enter');
  const config = cloneConfig(DEFAULT_CONFIG);
  config.simulation.particleCount = 2000;
  await page.locator('#preset-file').setInputFiles({
    name: 'count.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ schemaVersion: 2, app: '3D-WEB-05', config })),
  });
  await expect(count).toHaveValue('2000');
  await expect(feedback).toBeEmpty();
  await openStudioTab(page, 'presets');
  await page.locator('#restore-defaults').click();
  await expect(count).toHaveValue('65536');
  await page.evaluate(() => {
    window.uiTest.port.applyConfig = () => { throw new Error('private renderer detail'); };
  });
  await openStudioTab(page, 'sim');
  await count.fill('1000');
  await count.press('Enter');
  await expect(count).toHaveValue('65536');
  await expect(page.locator('#particle-count')).toHaveValue('65536');
  await expect(feedback).toHaveText('Không thể áp dụng số hạt. Số hạt trước đó vẫn được giữ.');
  await count.press('Tab');
  await expect(feedback).toBeVisible();

  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const slider = page.locator('#particle-count');
  await slider.fill('3000');
  await expect(slider).toHaveValue('65536');
  await expect(count).toHaveValue('65536');
  await expect(feedback).toHaveText('Không thể áp dụng số hạt. Số hạt trước đó vẫn được giữ.');
  await expect(page.locator('#toast')).not.toContainText('Không thể cập nhật renderer. Vui lòng thử lại.');
  expect(errors).toEqual([]);
});

test('preset v2 parameters preserve each mode and round-trip with metadata', async ({ page }) => {
  await page.goto(fixturePage);
  await openStudioTab(page, 'sim');
  const base = cloneConfig(DEFAULT_CONFIG);
  await page.locator('#preset-file').setInputFiles({
    name: 'showcase.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ schemaVersion: 2, app: '3D-WEB-05', name: 'Showcase', config: base })),
  });
  await expect(page.locator('#toast')).toContainText('Đã nhập preset hợp lệ');
  const commit = async (id: string, draft: string): Promise<void> => {
    const input = page.locator(`#${id}`);
    await input.fill(draft);
    await input.press('Enter');
    await input.press('Tab');
    await expect(input).toHaveValue(draft);
  };
  await page.evaluate(() => { window.uiTest.port.calls.length = 0; });
  await commit('spawn-radius', '100');
  await commit('lifetime', '0.501');
  await commit('attractor-radius', '50');
  await commit('attractor-damping', '0.8');
  expect(await page.evaluate(() => window.uiTest.port.calls.filter(c => c.type !== 'getStatus').map(c => c.type)))
    .toEqual(['applyConfig', 'applyConfig', 'applyConfig', 'applyConfig']);

  await page.locator('#strength').fill('0.201');
  await page.locator('#mode-vortex').click();
  await expect(page.locator('#attractor-radius')).toBeHidden();
  await expect(page.locator('#vortex-damping')).toBeVisible();
  await page.locator('#strength').fill('4');
  await commit('vortex-damping', '1');
  await page.locator('#mode-attractor').click();
  await expect(page.locator('#strength')).toHaveValue('0.201');
  await expect(page.locator('#attractor-damping')).toHaveValue('0.8');
  await page.locator('#mode-vortex').click();
  await expect(page.locator('#strength')).toHaveValue('4');
  await expect(page.locator('#vortex-damping')).toHaveValue('1');

  const downloaded = page.waitForEvent('download');
  await openStudioTab(page, 'presets');
  await page.locator('#export-preset').click();
  const path = await (await downloaded).path();
  const preset = parsePresetDocument(await readFile(path, 'utf8'));
  expect(preset).toMatchObject({
    name: 'Showcase',
    config: {
      mode: 'vortex', simulation: { ...base.simulation, spawnRadius: 100, lifetime: 0.501 },
      modes: {
        attractor: { attractorStrength: 0.201, attractorRadius: 50, attractorDamping: 0.8 },
        vortex: { vortexStrength: 4, vortexDamping: 1 },
      },
    },
  });
  await openStudioTab(page, 'presets');
  await page.locator('#restore-defaults').click();
  await expect(page.locator('#spawn-radius')).toHaveValue('10');
  await expect(page.locator('#lifetime')).toHaveValue('6');
  await expect(page.locator('#attractor-radius')).toHaveValue('6');
  await expect(page.locator('#attractor-damping')).toHaveValue('0.98');
  await page.locator('#preset-file').setInputFiles(path);
  await openStudioTab(page, 'sim');
  await expect(page.locator('#vortex-damping')).toBeVisible();
  await expect(page.locator('#vortex-damping')).toHaveValue('1');
  await expect(page.locator('#lifetime')).toHaveValue('0.501');
});

test('preset v2 parameters keep invalid drafts and restore the committed value on renderer rejection', async ({ page }) => {
  await page.goto(fixturePage);
  await openStudioTab(page, 'sim');
  const input = page.getByRole('spinbutton', { name: 'Lifetime (giây mô phỏng)' });
  const feedback = page.locator('#lifetime-error');
  await page.evaluate(() => { window.uiTest.port.calls.length = 0; });
  for (const invalid of ['', '0.499', '20.001', '1.0005']) {
    await input.fill(invalid);
    await input.press('Enter');
    await input.press('Tab');
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(feedback).toBeVisible();
  }
  expect(await page.evaluate(() => window.uiTest.port.calls.filter(c => c.type === 'applyConfig'))).toEqual([]);
  await page.evaluate(() => {
    window.uiTest.port.applyConfig = () => { throw new Error('private renderer detail'); };
  });
  await input.fill('20');
  await input.press('Enter');
  await input.press('Tab');
  await expect(input).toHaveValue('6');
  await expect(feedback).toHaveText('Không thể áp dụng. Giá trị trước đó vẫn được giữ.');
});

test('production WebGL2 applies phase 1 parameters and preserves them through reset @evidence', async ({ page, isMobile }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await fitSoftwareRuntimeViewport(page, isMobile);
  await page.goto('/?webgl=1');
  const supported = await page.evaluate(() => document.createElement('canvas').getContext('webgl2') !== null);
  test.skip(!supported, 'WebGL2 is unavailable in this browser');
  await expect(page.locator('#actual-backend')).toHaveText('WebGL2', { timeout: 60_000 });
  await openStudioTab(page, 'sim');
  await page.locator('#particle-count-exact').fill('1000');
  await page.locator('#particle-count-exact').press('Enter');
  await page.locator('#toggle-preview').click();

  for (const [id, value] of [['spawn-radius', '12.345'], ['lifetime', '2.001'],
    ['attractor-radius', '8.123'], ['attractor-damping', '0.912']]) {
    await page.locator(`#${id}`).fill(value);
    await page.locator(`#${id}`).press('Enter');
  }
  await page.locator('#mode-vortex').click();
  await page.locator('#vortex-damping').fill('0.981');
  await page.locator('#vortex-damping').press('Enter');
  await page.locator('#reset-preview').click();
  await page.locator('#toggle-preview').click();
  await expect(page.locator('#runtime-fps')).toHaveText(/^(?:<1|[1-9]\d*) FPS$/, { timeout: 20_000 });
  await expect(page.locator('#actual-backend')).toHaveText('WebGL2');
  const downloaded = page.waitForEvent('download');
  await openStudioTab(page, 'presets');
  await page.locator('#export-preset').click();
  const json = await readFile(await (await downloaded).path(), 'utf8');
  expect(parsePresetDocument(json).config).toMatchObject({
    mode: 'vortex',
    simulation: { particleCount: 1000, spawnRadius: 12.345, lifetime: 2.001 },
    modes: {
      attractor: { attractorRadius: 8.123, attractorDamping: 0.912 },
      vortex: { vortexDamping: 0.981 },
    },
  });
  await testInfo.attach('phase-1-webgl2.json', { body: json, contentType: 'application/json' });
  expect(errors).toEqual([]);
});
