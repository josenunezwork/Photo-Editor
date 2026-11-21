import { GENERAL_IMAGE_COLLECTION_LIMITS } from '@/lib/automation/generalImage/collection/collectionTypes';

const maximumActive = GENERAL_IMAGE_COLLECTION_LIMITS.activeItems;
let active = 0;
const waiting: Array<() => void> = [];

/** Mirrors the worker's global item ceiling within this browser runtime. */
export function acquireGeneralImageActiveItemSlot(signal: AbortSignal): Promise<(() => void) | null> {
  return new Promise(resolve => {
    let settled = false;
    const remove = () => { const index = waiting.indexOf(tryAdmit); if (index !== -1) waiting.splice(index, 1); signal.removeEventListener('abort', cancel); };
    const cancel = () => { if (settled) return; settled = true; remove(); resolve(null); };
    const tryAdmit = () => {
      if (settled) return;
      if (signal.aborted) { cancel(); return; }
      if (active >= maximumActive) return;
      settled = true; remove(); active += 1;
      let released = false;
      resolve(() => { if (released) return; released = true; active -= 1; for (const next of [...waiting]) { if (active >= maximumActive) break; next(); } });
    };
    waiting.push(tryAdmit); signal.addEventListener('abort', cancel, { once: true }); tryAdmit();
  });
}
