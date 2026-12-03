import { expect, type Page } from '@playwright/test';

export async function openStudioTab(page: Page, tab: 'sim' | 'visual' | 'presets'): Promise<void> {
  const toggle = page.locator('#studio-inspector-toggle');
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  const target = page.locator('#studio-tab-' + tab);
  if (await target.getAttribute('aria-selected') === 'false') await target.click();
  await expect(page.locator('#studio-panel-' + tab)).toBeVisible();
}
