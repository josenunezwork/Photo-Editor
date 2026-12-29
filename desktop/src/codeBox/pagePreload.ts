// The page of the program box's own hidden window. It mounts the closed frame that the mask and measurement box uses
// (same bridge, no origin, no address allowed), with a worker for one file inside, and passes frames between that
// worker and the main process. It never reads what a program says.

import { ipcRenderer } from 'electron';

import { BOX_FRAME, isFrameReady, readFrameReply } from '../../../src/lib/automation/programBox/frame';
import { PROGRAM_BOX_LIMITS } from '../../../src/lib/automation/programBox/programBox';

/** How often the frame says how much memory its process holds. */
const MEMORY_BEAT_MS = 100;

let frame: { readonly element: HTMLIFrameElement; readonly port: MessagePort } | null = null;
let turn = 0;

function mount(workerSource: string, toMain: MessagePort): Promise<void> {
  frame?.element.remove();
  frame = null;
  const element = document.createElement('iframe');
  element.setAttribute('sandbox', 'allow-scripts');
  element.srcdoc = BOX_FRAME;
  return new Promise((resolve) => {
    element.addEventListener('load', () => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = (ready: MessageEvent<unknown>) => {
        if (!isFrameReady(ready.data)) return;
        port1.onmessage = (event: MessageEvent<unknown>) => {
          const read = readFrameReply(event.data, PROGRAM_BOX_LIMITS.chunkBytes);
          const head = read?.header as { readonly ok?: unknown; readonly id?: unknown } | null | undefined;
          toMain.postMessage(read && head?.ok === true && head.id === turn ? { reply: new Uint8Array(read.payload) } : { broken: true });
        };
        frame = { element, port: port1 };
        resolve();
      };
      element.contentWindow?.postMessage({ op: 'init', workerSource, freshWorkerPerRun: false }, '*', [port2]);
    }, { once: true });
    document.documentElement.append(element);
  });
}

// The program's worker shares the process of the frame, not of this page. `private` counts what macOS has compressed or
// moved to the disk. It is quick, and silent while a program works without a pause: then the slower count from outside
// (electron.ts) is all there is.
if (!process.isMainFrame) {
  setInterval(() => { void process.getProcessMemoryInfo().then(info => { ipcRenderer.send('program-box-holds', info.private * 1024); }, () => undefined); }, MEMORY_BEAT_MS);
}

if (process.isMainFrame) ipcRenderer.on('program-box', (event) => {
  const toMain = event.ports[0]!;
  let work: Promise<void> = Promise.resolve();
  toMain.onmessage = ({ data }: MessageEvent<{ readonly mount?: string; readonly send?: Uint8Array }>) => {
    work = work.then(async () => {
      if (typeof data.mount === 'string') { await mount(data.mount, toMain); toMain.postMessage({ mounted: true }); return; }
      if (!data.send || !frame) return;
      const buffer = data.send.byteLength === data.send.buffer.byteLength ? data.send.buffer as ArrayBuffer : data.send.slice().buffer;
      turn += 1;
      frame.port.postMessage({ id: turn, rgbaBuffer: buffer, maxReplyBytes: PROGRAM_BOX_LIMITS.chunkBytes }, [buffer]);
    }).catch(() => { toMain.postMessage({ broken: true }); });
  };
});
