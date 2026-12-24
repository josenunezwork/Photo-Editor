import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';
export interface SubjectCutoutIdlePorts {
  canRun(): boolean;
  version(): unknown;
  warmModel(signal: AbortSignal): Promise<void>;
  warmPhoto(signal: AbortSignal): Promise<unknown>;
}

/** Idle work yields to input before another capture or inference can start. */
export function startSubjectCutoutIdle(ports: SubjectCutoutIdlePorts) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let idle: number | undefined;
  let frame: number | undefined;
  let controller: AbortController | null = null;
  let disposed = false;
  let modelReady = false;
  let completedVersion: unknown;
  let pointerDown = false;
  let failed = false;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const permitted = () => !disposed && !(memory !== undefined && memory <= 4) && !document.hidden && !pointerDown && ports.canRun();
  const cancel = () => {
    clearTimeout(timer); timer = undefined;
    if (idle !== undefined) window.cancelIdleCallback(idle);
    idle = undefined;
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    frame = undefined; controller?.abort(); controller = null;
  };
  const schedule = () => {
    if (disposed || (memory !== undefined && memory <= 4) || document.hidden || pointerDown || typeof window.requestIdleCallback !== 'function') return;
    timer = setTimeout(() => {
      timer = undefined;
      idle = window.requestIdleCallback(() => {
        idle = undefined;
        if (!permitted()) { schedule(); return; }
        const version = ports.version();
        if (failed || (modelReady && completedVersion === version)) return;
        const abort = new AbortController(); controller = abort;
        const watch = () => {
          frame = undefined;
          if (controller !== abort) return;
          if (!permitted() || ports.version() !== version) { cancel(); schedule(); return; }
          frame = window.requestAnimationFrame(watch);
        };
        frame = window.requestAnimationFrame(watch);
        const job = modelReady ? ports.warmPhoto(abort.signal) : ports.warmModel(abort.signal);
        void job.then(() => {
          if (abort.signal.aborted) return;
          if (!modelReady) modelReady = true;
          else completedVersion = version;
        }).catch(() => { if (!abort.signal.aborted) failed = true; }).finally(() => {
          if (controller === abort) {
            if (frame !== undefined) window.cancelAnimationFrame(frame);
            frame = undefined; controller = null; schedule();
          }
        });
      });
    }, 600);
  };
  const activity = () => { failed = false; cancel(); schedule(); };
  const press = () => { pointerDown = true; cancel(); };
  const release = () => { pointerDown = false; activity(); };
  const hide = () => { pointerDown = false; activity(); };
  window.addEventListener('pointerdown', press, true);
  window.addEventListener('pointerup', release, true);
  window.addEventListener('pointercancel', release, true);
  window.addEventListener('pointermove', activity, true);
  window.addEventListener('wheel', activity, { capture: true, passive: true });
  const removeKey = addCanvasKeyListener(window, 'keydown', activity, { capture: true, runsBehindHub: 'restarts an idle timer; changes nothing' });
  window.addEventListener('blur', hide);
  document.addEventListener('visibilitychange', hide);
  schedule();
  return {
    pause: cancel,
    resume: activity,
    dispose() {
      disposed = true; cancel();
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      window.removeEventListener('pointermove', activity, true);
      window.removeEventListener('wheel', activity, true);
      removeKey();
      window.removeEventListener('blur', hide);
      document.removeEventListener('visibilitychange', hide);
    },
  };
}
