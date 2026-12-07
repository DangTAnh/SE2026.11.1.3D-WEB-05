import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { openStudioTab } from '../support/studioNavigation.ts';

const fixture = '/tests/e2e/fixtures/renderer-port.html?visual-prototype=1';

test.beforeEach(async ({ page }) => {
  await page.goto(fixture);
  await openStudioTab(page, 'visual');
});

test('prototype replays the committed look after a capability downgrade and recovery', async ({ page }) => {
  const bloom = page.getByRole('checkbox', { name: 'Bật Bloom' });
  const trail = page.getByRole('checkbox', { name: 'Bật vệt chuyển động' });
  const color = page.getByLabel('Chế độ màu');
  const camera = page.getByLabel('Góc máy đặt sẵn');
  const capture = page.locator('#prototype-png');
  await expect(bloom).toBeDisabled();
  await expect(camera).toBeDisabled();
  await expect(capture).toBeDisabled();
  await page.evaluate(() => window.studioVisualTest!.setBackend('full'));
  await bloom.check();
  await trail.check();
  for (const [name, value] of [['bloomStrength', '1.7'], ['bloomRadius', '0.63'],
    ['bloomThreshold', '0.22'], ['trailsDamping', '0.89']]) {
    const input = page.locator(`[name="${name}"]`);
    await input.fill(value);
    await input.press('Tab');
  }
  await color.selectOption('velocity');
  await camera.selectOption('closeup');
  const calls = () => page.evaluate(() => window.studioVisualTest!.calls);
  const expected = {
    bloomEnabled: true, bloomStrength: 1.7, bloomRadius: 0.63, bloomThreshold: 0.22,
    trailsEnabled: true, trailsDamping: 0.89, colorMode: 'velocity',
  };
  expect((await calls()).slice(-2)).toEqual([expected, 'closeup']);

  await page.evaluate(() => window.studioVisualTest!.rejectUpdates(true));
  await color.selectOption('age');
  await expect(color).toHaveValue('velocity');
  await expect(page.locator('#prototype-feedback')).toContainText('Đã giữ giá trị trước');
  await camera.selectOption('top');
  await expect(camera).toHaveValue('closeup');
  await expect(page.locator('#prototype-feedback')).toContainText('Đã giữ giá trị trước');
  await page.evaluate(() => {
    window.studioVisualTest!.rejectUpdates(false);
    window.studioVisualTest!.downgradeCurrent();
  });
  await expect(bloom).toBeDisabled();
  await expect(bloom).not.toBeChecked();
  await expect(trail).toBeDisabled();
  await expect(color).toHaveValue('solid');
  expect(await color.locator('option[value="velocity"]').evaluate((option: HTMLOptionElement) => option.disabled)).toBe(true);
  await expect(camera).toHaveValue('orbit');
  await expect(capture).toBeDisabled();
  await expect(page.locator('#prototype-visual-state')).toHaveText(
    'webgpu · Yêu cầu: Bloom bật, Trails bật, velocity, closeup. Đang áp dụng: Bloom tắt, Trails tắt, solid, orbit.',
  );
  expect((await calls()).at(-2)).toMatchObject({ bloomEnabled: false, trailsEnabled: false, colorMode: 'solid' });

  await page.evaluate(() => window.studioVisualTest!.setBackend('full'));
  await expect(bloom).toBeChecked();
  await expect(trail).toBeChecked();
  await expect(capture).toBeEnabled();
  expect((await calls()).slice(-2)).toEqual([expected, 'closeup']);

  await page.locator('#reset-preview').click();
  await expect(bloom).toBeChecked();
  await expect(camera).toHaveValue('closeup');
  await openStudioTab(page, 'presets');
  await page.locator('#restore-defaults').click();
  await openStudioTab(page, 'visual');
  await expect(bloom).not.toBeChecked();
  await expect(trail).not.toBeChecked();
  await expect(camera).toHaveValue('orbit');
  await expect(page.locator('[name="bloomRadius"]')).toHaveValue('0.4');
  await expect(page.locator('[name="bloomThreshold"]')).toHaveValue('0.1');
  await expect(page.locator('[name="trailsDamping"]')).toHaveValue('0.92');
});

test('prototype downloads a fixture PNG, handles failure and ignores capture after backend recovery', async ({ page }) => {
  await page.evaluate(() => window.studioVisualTest!.setBackend('full'));
  const capture = page.locator('#prototype-png');
  const feedback = page.locator('#prototype-feedback');
  await capture.click();
  await expect(capture).toBeDisabled();
  await capture.dispatchEvent('click');
  expect(await page.evaluate(() => window.studioVisualTest!.captureRequests())).toBe(1);
  await page.evaluate(() => window.studioVisualTest!.finishCapture('failure'));
  await expect(feedback).toHaveText('Không thể xuất PNG thử nghiệm.');
  await expect(capture).toBeEnabled();
  await capture.click();
  await page.evaluate(() => window.studioVisualTest!.finishCapture('cancel'));
  await expect(feedback).toHaveText('Đã hủy yêu cầu PNG thử nghiệm.');
  await expect(capture).toBeEnabled();

  // The old generation must never invoke a DOM download when it completes.
  await page.evaluate(() => {
    document.body.dataset.prototypeDownloads = '0';
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      document.body.dataset.prototypeDownloads = String(Number(document.body.dataset.prototypeDownloads) + 1);
      click.call(this);
    };
  });
  await capture.click();
  await page.evaluate(async () => {
    window.studioVisualTest!.setBackend('limited');
    await window.studioVisualTest!.finishCapture();
  });
  await expect(capture).toBeDisabled();
  await expect(feedback).toHaveText('Đã cập nhật khả năng của backend thử nghiệm.');
  await expect(page.locator('body')).toHaveAttribute('data-prototype-downloads', '0');

  await page.evaluate(() => window.studioVisualTest!.setBackend('full'));
  for (const outcome of ['bad-signature', 'bad-dimensions'] as const) {
    await capture.click();
    await page.evaluate(value => window.studioVisualTest!.finishCapture(value), outcome);
    await expect(feedback).toHaveText('Không thể xuất PNG thử nghiệm.');
    await expect(page.locator('body')).toHaveAttribute('data-prototype-downloads', '0');
  }
  const download = page.waitForEvent('download');
  await capture.click();
  await page.evaluate(() => window.studioVisualTest!.finishCapture());
  const png = await download;
  expect(png.suggestedFilename()).toBe('studio-fake-port.png');
  const bytes = await readFile(await png.path());
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(bytes.readUInt32BE(16)).toBe(2);
  expect(bytes.readUInt32BE(20)).toBe(1);
  await expect(feedback).toHaveText('Đã nhận PNG thử nghiệm.');
  await expect(page.locator('body')).toHaveAttribute('data-prototype-downloads', '1');
});

test('keyboard reaches supported prototype controls and skips unsupported capabilities', async ({ page, isMobile }, testInfo) => {
  if (isMobile) await page.setViewportSize({ width: 390, height: 844 });
  const section = page.getByRole('region', { name: 'Hiệu ứng và PNG thử nghiệm' });
  const controls = section.locator('input, select, button');
  const cameraDistance = page.locator('#camera-distance');
  const bloom = section.getByRole('checkbox', { name: 'Bật Bloom' });
  const capture = section.getByRole('button', { name: 'Xuất PNG thử nghiệm' });
  await expect(controls).toHaveCount(9);
  await page.evaluate(() => window.studioVisualTest!.setBackend('unavailable'));
  for (const control of await controls.all()) await expect(control).toBeDisabled();
  await cameraDistance.focus();
  await page.keyboard.press('Tab');
  expect(await section.evaluate(node => node.contains(document.activeElement))).toBe(false);
  await bloom.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('unsupported.png') });

  await page.evaluate(() => window.studioVisualTest!.setBackend('full'));
  await cameraDistance.focus();
  await page.keyboard.press('Tab');
  await expect(bloom).toBeFocused();
  expect(await bloom.evaluate(node => node.matches(':focus-visible'))).toBe(true);
  await page.keyboard.press('Space');
  await expect(bloom).toBeChecked();
  await page.screenshot({ path: testInfo.outputPath('focus-bloom.png') });
  for (const control of (await controls.all()).slice(1)) {
    await page.keyboard.press('Tab');
    await expect(control).toBeFocused();
    expect(await control.evaluate(node => node.matches(':focus-visible'))).toBe(true);
  }
  await expect(capture).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath('focus-png.png') });
  await page.keyboard.press('Enter');
  await expect(capture).toBeDisabled();
  await page.evaluate(() => window.studioVisualTest!.finishCapture('failure'));
  await expect(section.getByRole('status')).toHaveText('Không thể xuất PNG thử nghiệm.');
  await expect(capture).toBeEnabled();
});

test('visual prototype passes automated accessibility checks @a11y', async ({ page }) => {
  for (const state of ['full', 'limited'] as const) {
    await page.evaluate(value => window.studioVisualTest!.setBackend(value), state);
    const { violations } = await new AxeBuilder({ page })
      .include('[aria-label="Hiệu ứng và PNG thử nghiệm"]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(violations).toEqual([]);
  }
});
