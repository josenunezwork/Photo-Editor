/** Uses the moment in which a person only looks at a photo to get it ready for the tools that have to look at it too. */
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';

export interface PhotoHeadStartPorts {
  canRun(): boolean;
  /** The state of the photo in front; null where there is nothing to prepare. */
  version(): string | null;
  /** `turn` is waited for between two steps: it lets the next one begin in a quiet moment. */
  prepare(signal: AbortSignal, turn: () => Promise<void>): Promise<void>;
}

/** Without a press, a key or the wheel for this long, a person is looking or thinking. */
const QUIET_MS = 1500;
/** How often a photo in work, or one that waits for the canvas to rest, is asked about. */
const LOOK_AGAIN_MS = 250;
/** In gigabytes. A device with no more has none to spare for this. */
const SMALL_MEMORY = 4;

/**
 * Prepares each state of the photo once. A press lets no further step begin, but leaves the one that runs to the tool that may
 * want it: stopping it would throw away the started model as well. Another photo, another state of it or a hidden page stops all.
 */
export function startPhotoHeadStart(ports: PhotoHeadStartPorts) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: { readonly version: string; readonly abort: AbortController } | null = null;
  let prepared: string | null = null;
  let quietFrom = performance.now() + QUIET_MS;
  let isPressed = false, isHeld = false, isDisposed = false;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const isQuiet = () => !isPressed && !isHeld && performance.now() >= quietFrom && ports.canRun();
  const turn = (signal: AbortSignal) => new Promise<void>((resolve) => {
    const ask = () => { if (signal.aborted || isQuiet()) resolve(); else setTimeout(ask, LOOK_AGAIN_MS); };
    setTimeout(ask);
  });
  const look = () => {
    timer = undefined;
    if (isDisposed || document.hidden) return;
    const version = ports.version();
    // It ends within its step; the next one waits for that, so that two never run at a time.
    if (running && running.version !== version) running.abort.abort();
    if (!running) {
      if (version === null || version === prepared) return;
      if (isQuiet()) {
        running = { version, abort: new AbortController() };
        const { signal } = running.abort;
        prepared = version;
        void ports.prepare(signal, () => turn(signal)).catch(() => undefined).finally(() => { running = null; wake(); });
      }
    }
    timer = setTimeout(look, LOOK_AGAIN_MS);
  };
  const wake = () => { if (!isDisposed && !(memory !== undefined && memory <= SMALL_MEMORY)) timer ??= setTimeout(look, LOOK_AGAIN_MS); };
  const activity = () => { quietFrom = performance.now() + QUIET_MS; wake(); };
  const press = () => { isPressed = true; activity(); };
  const release = () => { isPressed = false; activity(); };
  const hide = () => {
    // What it had begun is gone, so the photo is prepared from the start when the page is back.
    if (document.hidden && running) { running.abort.abort(); prepared = null; }
    release();
  };
  const removeKey = addCanvasKeyListener(window, 'keydown', activity, { capture: true, runsBehindHub: 'puts off work nobody waits for; changes nothing' });
  const heard = [['pointerdown', press], ['pointerup', release], ['pointercancel', release], ['wheel', activity]] as const;
  for (const [name, listener] of heard) window.addEventListener(name, listener, { capture: true, passive: true });
  window.addEventListener('blur', release);
  document.addEventListener('visibilitychange', hide);
  wake();
  return {
    /** Lets nothing new begin until `resume`. */
    hold() { isHeld = true; },
    resume() { isHeld = false; activity(); },
    dispose() {
      isDisposed = true;
      clearTimeout(timer);
      running?.abort.abort();
      removeKey();
      for (const [name, listener] of heard) window.removeEventListener(name, listener, { capture: true });
      window.removeEventListener('blur', release);
      document.removeEventListener('visibilitychange', hide);
    },
  };
}
