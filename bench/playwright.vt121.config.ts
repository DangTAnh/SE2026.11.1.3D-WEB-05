import { defineConfig } from '@playwright/test';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import shared from '../playwright.config.ts';

const root = resolve(process.env.VT121_ROOT ?? '.');
const baseURL = 'http://127.0.0.1:4173';
const profileConfig = fileURLToPath(new URL('./vite.vt121-profile.config.ts', import.meta.url));
const profile = process.env.VT121_PROFILE === '1';

export default defineConfig({
  testDir: '.',
  testMatch: 'vt121-load.spec.ts',
  projects: shared.projects?.filter(project => project.name === 'desktop-chromium'),
  use: shared.use,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: 'line',
  webServer: {
    cwd: root,
    command: 'npm run dev -- --host 127.0.0.1 --port 4173 --strictPort'
      + (profile ? ' --config "' + profileConfig + '"' : ''),
    url: baseURL,
    reuseExistingServer: false,
  },
});
