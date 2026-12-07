import { test, expect } from '@playwright/test';
import { cloneConfig, DEFAULT_CONFIG } from '../../src/presets/preset.ts';
import { readFile } from 'node:fs/promises';
const fixture = '/tests/e2e/fixtures/renderer-port.html';
const documentA = () => ({ schemaVersion: 2, app: '3D-WEB-05', name: 'After import', config: {
  ...cloneConfig(DEFAULT_CONFIG), mode: 'vortex', backendPreference: 'webgl2',
  simulation: { ...DEFAULT_CONFIG.simulation, particleCount: 32000, speed: 2.2, particleSize: 4 },
  rendering: { ...DEFAULT_CONFIG.rendering, backgroundColor: '#123456', particleColor: '#ff8800', opacity: .7 },
  camera: { enabled: false, autoRotate: true, distance: 45 },
} });
async function exported(page: import('@playwright/test').Page) {
  const wait = page.waitForEvent('download'); await page.locator('#export-preset').click();
  const file = await wait; return JSON.parse(await readFile((await file.path())!, 'utf8'));
}
test('VT121-V2-E1 import and Undo restore complete nested document and port config once', async ({ page }) => {
  await page.goto(fixture);
  await page.locator('#speed').fill('1.8');
  const before = await exported(page);
  const after = documentA();
  await page.locator('#preset-file').setInputFiles({ name: 'v2.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(after)) });
  await expect(page.locator('#mode-vortex')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#particle-count')).toHaveValue('32000');
  expect(await exported(page)).toEqual(after);
  const undo = page.getByRole('button', { name: 'Undo import', exact: true });
  await expect(undo).toBeEnabled({ timeout: 3000 });
  await undo.click();
  expect(await exported(page)).toEqual(before);
  await expect(page.locator('#speed')).toHaveValue('1.8');
  expect(await page.evaluate(() => window.uiTest.port.calls.filter(c => c.type === 'applyConfig').at(-1))).toMatchObject({config: before.config});
  await expect(undo).toBeDisabled();
});

test('VT121-V2-E2 1MB import and byte/JSON rejections preserve complete document/history', async ({page})=>{
 await page.goto(fixture); const before=await exported(page);const after=documentA();
 const raw=JSON.stringify(after).padEnd(1000000,' ');expect(Buffer.byteLength(raw)).toBe(1000000);
 await page.locator('#preset-file').setInputFiles({name:'valid.json',mimeType:'application/json',buffer:Buffer.from(raw)});
 await expect(page.locator('#toast')).toContainText('Đã nhập preset hợp lệ');
 for(const [raw,message] of [['','rỗng'],['0','định dạng'],['{}','thiếu'],['{bad','JSON'],[' '.repeat(1000001),'1 MB']]){
  await page.locator('#preset-file').setInputFiles({name:'invalid.json',mimeType:'application/json',buffer:Buffer.from(raw)});
  await expect(page.locator('#toast')).toContainText(message);expect(await exported(page)).toEqual(after);
  await expect(page.getByRole('button',{name:'Undo import',exact:true})).toBeEnabled();
 }
 await page.getByRole('button',{name:'Undo import',exact:true}).click();expect(await exported(page)).toEqual(before);
});
test('VT121-V2-E3 manual edit clears history; actual deferred File.text uses latest request wins',async({page})=>{
 await page.goto(fixture);const after=documentA();
 await page.locator('#preset-file').setInputFiles({name:'valid.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(after))});
 const undo=page.getByRole('button',{name:'Undo import',exact:true});await expect(undo).toBeEnabled();
 await page.locator('#speed').fill('1.8');await expect(undo).toBeDisabled();
 for(const stale of [JSON.stringify(after),'{invalid']){
  await page.goto(fixture);const before=await exported(page);
  await page.evaluate(stale=>{
   const original=File.prototype.text;
   File.prototype.text=function(){if(this.name==='slow.json')return new Promise<string>(resolve=>{(window as unknown as {vt121Release:()=>void}).vt121Release=()=>resolve(stale);});return original.call(this);};
  },stale);
  await page.locator('#preset-file').setInputFiles({name:'slow.json',mimeType:'application/json',buffer:Buffer.from('{}')});
  await expect.poll(()=>page.evaluate(()=>typeof(window as unknown as {vt121Release?:()=>void}).vt121Release)).toBe('function');
  const latest={...after,name:'Latest request'};
  await page.locator('#preset-file').setInputFiles({name:'latest.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(latest))});
  await expect(page.locator('#toast')).toContainText('Đã nhập preset hợp lệ');
  await page.evaluate(async()=>{(window as unknown as {vt121Release:()=>void}).vt121Release();await Promise.resolve();await Promise.resolve();});
  await expect(page.locator('#toast')).toHaveText('Đã nhập preset hợp lệ.');
  expect(await exported(page)).toEqual(latest);
  await page.getByRole('button',{name:'Undo import',exact:true}).click();expect(await exported(page)).toEqual(before);
 }
});
test('VT121-V2-E4 partial renderer apply and failed Undo recover UI/port and preserve history',async({page})=>{
 await page.goto(fixture);const before=await exported(page);const after=documentA();
 const failNext=async()=>page.evaluate(()=>{
  const original=window.uiTest.port.applyConfig.bind(window.uiTest.port);let once=true;
  window.uiTest.port.applyConfig=config=>{original(config);if(once){once=false;throw new Error('sensitive partial failure');}};
 });
 await failNext();
 await page.locator('#preset-file').setInputFiles({name:'partial.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(after))});
 await expect(page.locator('#toast')).toContainText('Không thể áp dụng cấu hình');
 expect(await exported(page)).toEqual(before);
 expect(await page.evaluate(()=>window.uiTest.port.calls.filter(c=>c.type==='applyConfig').at(-1))).toMatchObject({config:before.config});
 const undo=page.getByRole('button',{name:'Undo import',exact:true});await expect(undo).toBeDisabled();
 await page.locator('#preset-file').setInputFiles({name:'ok.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(after))});
 await expect(undo).toBeEnabled();await failNext();await undo.click();
 await expect(page.locator('#toast')).toContainText('Không thể áp dụng cấu hình');
 expect(await exported(page)).toEqual(after);
 expect(await page.evaluate(()=>window.uiTest.port.calls.filter(c=>c.type==='applyConfig').at(-1))).toMatchObject({config:after.config});
 await expect(undo).toBeEnabled();await undo.click();expect(await exported(page)).toEqual(before);await expect(undo).toBeDisabled();
});

test('exact counts rebuild through applyConfig without an extra reset, and named predecessor is restored by keyboard @a11y', async ({ page }) => {
  await page.goto(fixture);
  const undo = page.getByRole('button', { name: 'Undo import', exact: true });
  await expect(undo).toBeDisabled();
  const before = documentA();
  before.name = 'Named predecessor';
  before.config.simulation.particleCount = 65536;
  before.config.modes.attractor.attractorStrength = 3.141;
  before.config.modes.vortex.vortexStrength = 2.718;
  const after = documentA();
  after.config.simulation.particleCount = 500000;
  const importFile = (document: ReturnType<typeof documentA>) => page.locator('#preset-file').setInputFiles({
    name: 'count.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(document)),
  });

  await importFile(before);
  await expect(page.locator('#particle-count')).toHaveValue('65536');
  await page.evaluate(() => { window.uiTest.port.calls.length = 0; });
  await importFile(after);
  await expect(page.locator('#particle-count')).toHaveValue('500000');
  await expect(undo).toBeEnabled();
  await page.locator('#import-preset').focus();
  await page.keyboard.press('Tab');
  await expect(undo).toBeFocused();
  await expect(undo).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Enter');
  await expect(undo).toBeDisabled();
  await expect(page.locator('#import-preset')).toBeFocused();
  await expect(page.locator('#toast')).toHaveAttribute('role', 'status');
  await expect(page.locator('#toast')).toContainText('Đã hoàn tác import preset.');
  await expect(page.locator('#particle-count')).toHaveValue('65536');
  expect(await exported(page)).toEqual(before);

  const changes = await page.evaluate(() => window.uiTest.port.calls.filter(
    call => call.type === 'applyConfig' || call.type === 'reset',
  ));
  expect(changes).toEqual([
    { type: 'applyConfig', config: after.config },
    { type: 'applyConfig', config: before.config },
  ]);
});

test('same-count import and Undo commit despite reset warning, and consume history once', async ({ page }) => {
  await page.goto(fixture);
  const before = await exported(page);
  const after = documentA();
  after.config.simulation.particleCount = DEFAULT_CONFIG.simulation.particleCount;
  await page.evaluate(() => {
    window.uiTest.port.reset = () => { throw new Error('reset fault'); };
  });
  await page.locator('#preset-file').setInputFiles({
    name: 'warn.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(after)),
  });
  const toast = page.locator('#toast');
  const undo = page.getByRole('button', { name: 'Undo import', exact: true });
  await expect(toast).toHaveAttribute('data-tone', 'info');
  await expect(toast).toContainText('Cấu hình đã được áp dụng');
  expect(await exported(page)).toEqual(after);
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(toast).toHaveAttribute('data-tone', 'info');
  await expect(toast).toContainText('Cấu hình đã được áp dụng');
  expect(await exported(page)).toEqual(before);
  await expect(undo).toBeDisabled();
});

test('failed renderer rollback surfaces inconsistent state and retains Undo for explicit retry', async ({ page }) => {
  await page.goto(fixture);
  const before = await exported(page);
  const committed = documentA();
  const upload = (document: ReturnType<typeof documentA>) => page.locator('#preset-file').setInputFiles({
    name: 'rollback.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(document)),
  });
  await upload(committed);
  const undo = page.getByRole('button', { name: 'Undo import', exact: true });
  await expect(undo).toBeEnabled();
  await page.evaluate(() => {
    const original = window.uiTest.port.applyConfig.bind(window.uiTest.port);
    let attempt = 0;
    window.uiTest.port.applyConfig = config => {
      attempt += 1;
      if (attempt !== 2) original(config);
      if (attempt <= 2) throw new Error('renderer fault');
    };
  });
  const rejected = documentA();
  rejected.config.simulation.speed = 2.8;
  await upload(rejected);
  await expect(page.locator('#toast')).toContainText('renderer có thể không nhất quán');
  await expect(page.locator('#lab-shell')).toHaveAttribute('data-runtime-phase', 'error');
  expect(await exported(page)).toEqual(committed);
  expect(await page.evaluate(() => window.uiTest.port.lastConfig)).toEqual(rejected.config);
  await expect(undo).toBeEnabled();
  await undo.click();
  expect(await exported(page)).toEqual(before);
  expect(await page.evaluate(() => window.uiTest.port.lastConfig)).toEqual(before.config);
  await expect(undo).toBeDisabled();
  await expect(page.locator('#lab-shell')).toHaveAttribute('data-runtime-phase', 'ready');
});


for (const action of ['defaults', 'backend preference', 'apply backend'] as const) {
  test(action + ' invalidates existing Undo history', async ({ page }) => {
    await page.goto(action === 'apply backend' ? '/tests/e2e/fixtures/backend-session.html' : fixture);
    await page.locator('#preset-file').setInputFiles({
      name: 'invalidation.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(documentA())),
    });
    const undo = page.getByRole('button', { name: 'Undo import', exact: true });
    await expect(undo).toBeEnabled();
    if (action === 'defaults') await page.locator('#restore-defaults').click();
    if (action === 'backend preference') await page.locator('#backend').selectOption('auto');
    if (action === 'apply backend') await page.locator('#apply-backend').click();
    await expect(undo).toBeDisabled();
  });
}
