import { installVisualFixture } from './studio-visual-prototype.ts';
import '../../../src/ui/styles/main.css';
import '../../../src/ui/styles/tokens.css';
import { composeLab } from '../../../src/composition.ts';
import { mountLabUI, prepareLabUI } from '../../../src/ui/app.ts';
import { FakeRenderer } from '../../support/fakeRenderer.ts';
import type { RendererStatus } from '../../../src/core/renderer/RendererPort.ts';

declare global {
  interface Window {
    initialRendererApplyFailure?: boolean;
    deferRendererInit?: boolean;
    finishRendererInit?: () => void;
    uiTest: {
      port: FakeRenderer; unmount: () => void; finishImport?: () => void;
      setStatus: (status: Partial<RendererStatus>) => void;
      setFailure: (failed: boolean) => void;
    };
  }
}

const TARGET = { width: 800, height: 600, pixelRatio: 1 };

class ControlledRenderer extends FakeRenderer {
  failed = false;

  override async init(...args: Parameters<FakeRenderer['init']>): ReturnType<FakeRenderer['init']> {
    if (window.deferRendererInit) {
      await new Promise<void>((resolve) => { window.finishRendererInit = resolve; });
    }
    return super.init(...args);
  }

  override getStatus(): RendererStatus {
    if (this.failed) throw new Error('internal test failure');
    return super.getStatus();
  }

  override applyConfig(...args: Parameters<FakeRenderer['applyConfig']>): void {
    if (window.initialRendererApplyFailure) throw new Error('internal apply failure');
    super.applyConfig(...args);
  }
}

const port = new ControlledRenderer({
  actual: 'webgpu', requested: 'auto', running: true, gpuTimingAvailable: false,
});
const root = document.querySelector<HTMLElement>('#app');
if (!root) throw new Error('Missing test root');
prepareLabUI(root);
const unmount = await composeLab({
  createPort: () => port,
  createTarget: () => TARGET,
  mountUI: (injected) => mountLabUI(root, injected),
});
window.uiTest = {
  port, unmount,
  setStatus: (status) => { port.setStatus(status); },
  setFailure: (failed) => { port.failed = failed; },
};

declare global {
  interface Window { studioVisualTest?: ReturnType<typeof installVisualFixture>; }
}

const visualPanel = document.querySelector<HTMLElement>('#studio-panel-visual');
if (visualPanel && new URLSearchParams(location.search).has('visual-prototype')) {
  window.studioVisualTest = installVisualFixture(visualPanel);
}
