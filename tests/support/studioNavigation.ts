import { expect, type Page } from '@playwright/test';

export async function openStudioTab(page: Page, tab: 'sim' | 'visual' | 'presets'): Promise<void> {
  const toggle = page.locator('#studio-inspector-toggle');
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  const target = page.locator('#studio-tab-' + tab);
  if (await target.getAttribute('aria-selected') === 'false') await target.click();
  await expect(page.locator('#studio-panel-' + tab)).toBeVisible();
}

/** Keep lifecycle checks near the prototype's canvas size on CI software GL.
 * The layout and accessibility suites retain their full-size viewports.
 */
export async function fitSoftwareRuntimeViewport(page: Page, isMobile: boolean): Promise<void> {
  await page.setViewportSize(isMobile ? { width: 500, height: 600 } : { width: 850, height: 600 });
}
