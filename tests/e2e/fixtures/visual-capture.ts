import { FrameCaptureError, type FrameCapture, type FrameCaptureFailure } from '../../../src/core/types/visual.ts';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jVWQAAAAASUVORK5CYII=';

export function controlCapture() {
  const port = window.uiTest.port;
  let requests = 0;
  let pending: { resolve: (capture: FrameCapture) => void; reject: (error: Error) => void } | undefined;
  port.capturePng = () => {
    requests++;
    return new Promise<FrameCapture>((resolve, reject) => { pending = { resolve, reject }; });
  };
  return {
    requests: () => requests,
    finish(reason?: FrameCaptureFailure | 'invalid-image') {
      if (!pending) throw new Error('No pending capture');
      const { resolve, reject } = pending;
      pending = undefined;
      if (reason && reason !== 'invalid-image') {
        reject(new FrameCaptureError(reason));
        return;
      }
      resolve({ bytes: Uint8Array.from(atob(png), char => char.charCodeAt(0)),
        width: reason === 'invalid-image' ? 2 : 1, height: 1 });
    },
  };
}

declare global {
  interface Window { visualCaptureTest?: ReturnType<typeof controlCapture> }
}
