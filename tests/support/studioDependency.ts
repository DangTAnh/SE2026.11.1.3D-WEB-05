import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

// Temporary for the #139 draft. Replace with static imports once #143 reaches dev.
// A partial integration must fail, never skip based on a missing control at runtime.
const sources = ['src/ui/controls/studio.ts', 'src/ui/overlays/sparkline.ts', 'src/presets/gallery.ts'];
const installed = sources.filter(file => existsSync(resolve(file)));
if (installed.length && installed.length !== sources.length) {
  throw new Error('Incomplete Studio integration: missing ' + sources.filter(file => !installed.includes(file)).join(', '));
}
export const awaitingStudio = installed.length === 0;
