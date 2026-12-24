import { useEditorStore } from '@/state/editorStore';
import { BEFORE_COPY, COMPARE_PILL_CLASS } from '@/ui/primitives/beforeCompare';
import { MOTION_MS, motionStill } from '@/ui/primitives/motion';
import { SKELETON_SHEEN_SECONDS } from '@/ui/primitives/SkeletonSheen';

export interface PhotoVeil {
  readonly setBefore: (on: boolean) => void;
  readonly setWorking: (on: boolean) => void;
  readonly dispose: () => void;
}

/**
 * What a filter says on the photo: the word Before, and a sheen while its result is on the way. Plain DOM and not a
 * component, because on Apply it outlives the dialog that made it.
 */
export function createPhotoVeil(): PhotoVeil {
  const root = document.createElement('div');
  root.setAttribute('aria-hidden', 'true');
  root.dataset.photoActionVeil = 'true';
  root.className = 'pointer-events-none fixed z-[2] overflow-hidden';
  const pill = document.createElement('span');
  pill.className = `${COMPARE_PILL_CLASS} left-3 top-3`;
  pill.textContent = BEFORE_COPY.before;
  pill.hidden = true;
  const sheen = document.createElement('span');
  sheen.className = 'absolute inset-0 block opacity-0 transition-opacity duration-[var(--mo-swap)] ease-pro';
  const band = document.createElement('span');
  band.className = 'absolute inset-y-0 left-0 block w-[40%]';
  band.style.background = 'linear-gradient(90deg, transparent, var(--skeleton-band) 50%, transparent)';
  sheen.append(band);
  root.append(sheen, pill);

  const place = () => {
    const { document: photo, viewport } = useEditorStore.getState();
    const box = globalThis.document.getElementById('canvas-workspace')?.getBoundingClientRect();
    if (!photo || !box) { root.hidden = true; return; }
    const left = Math.max(box.left, box.left + viewport.panX), top = Math.max(box.top, box.top + viewport.panY);
    const right = Math.min(box.right, box.left + viewport.panX + photo.width * viewport.zoom);
    const bottom = Math.min(box.bottom, box.top + viewport.panY + photo.height * viewport.zoom);
    root.hidden = right <= left || bottom <= top;
    Object.assign(root.style, { height: `${String(bottom - top)}px`, left: `${String(left)}px`, top: `${String(top)}px`, width: `${String(right - left)}px` });
  };
  let working = false;
  document.body.append(root);
  place();
  const stopStore = useEditorStore.subscribe((next, before) => {
    if (next.viewport !== before.viewport || next.canvasSize !== before.canvasSize || next.document !== before.document) place();
  });
  window.addEventListener('resize', place);

  return {
    dispose: () => {
      stopStore();
      window.removeEventListener('resize', place);
      root.remove();
    },
    setBefore: (on) => { pill.hidden = !on; },
    setWorking: (on) => {
      if (on === working) return;
      working = on;
      place();
      const still = motionStill();
      band.style.transform = still ? 'translateX(75%) skewX(-20deg)' : '';
      if (on) band.style.animation = !still ? `energy-sheen ${String(SKELETON_SHEEN_SECONDS)}s linear infinite` : '';
      sheen.style.opacity = on ? '0.24' : '0';
      if (!on) window.setTimeout(() => { if (!working) band.style.animation = ''; }, MOTION_MS.swap);
    },
  };
}
