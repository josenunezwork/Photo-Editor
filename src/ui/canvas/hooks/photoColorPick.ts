import type { Compositor } from '@/engine/Compositor';
import { rgbaToHex } from '@/lib/color/color';
import { colorName } from '@/lib/shell/colorName';
import { PHOTO_PICK_CONTROL } from '@/lib/color/photoColorSource';
import { publishSelectionOverlayActive } from '@/lib/shell/canvasDraftPresence';
import { useEditorStore } from '@/state/editorStore';
import { readCanvasInk } from '@/ui/canvas/overlay/canvasInk';
import { pickableColor, pickerSampleWindow } from '@/ui/canvas/pixelOps/pickerSample';

import { paintPickerLoupe, patchCovers, pickerPatch, PICKER_PATCH_SIZE, rgbReadout, samplePatch, type PickerPatch, type PickerSurfacePoint } from './pickerLoupe';
import { hidePointerReadout, placeBesidePointer } from './pointerReadout';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';

const TRANSPARENT = 'Transparent';

/**
 * One pick from the photo for a color control, with the Color Picker's own loupe. A clear sheet over the canvas takes the
 * pointer, so the tool in hand, an open text edit and the foreground color stay as they are. It reads the merged photo:
 * what is under the pointer is what a person means here. The wheel still pans and zooms the photo below.
 */
export function pickPhotoColor(compositor: Compositor, loupe: HTMLElement, before: string, signal: AbortSignal): Promise<string | null> {
  const host = loupe.parentElement;
  if (!host) return Promise.resolve(null);
  return new Promise((resolve) => {
    const sheet = document.createElement('div');
    sheet.className = 'cursor-picker-tool fixed z-dialog touch-none';
    // Pickers take a press inside this Radix wrapper as their own, not as a press outside that settles them.
    sheet.setAttribute('data-radix-popper-content-wrapper', '');
    sheet.dataset.photoColorSheet = '';
    // A modal popover makes the page around it ignore the pointer.
    sheet.style.pointerEvents = 'auto';
    const place = () => {
      const box = host.getBoundingClientRect();
      Object.assign(sheet.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
    };
    const ink = readCanvasInk();
    const size = useEditorStore.getState().toolOptions.pickerSampleSize;
    let pointer: { x: number; y: number } | null = null;
    let patch: { pixels: PickerPatch; document: unknown } | null = null;
    let reading = false;
    let frame = 0;
    let done = false;

    const surfacePoint = (): PickerSurfacePoint | null => {
      const { document: photo, viewport } = useEditorStore.getState();
      if (!photo || !pointer) return null;
      const x = Math.floor((pointer.x - viewport.panX) / viewport.zoom);
      const y = Math.floor((pointer.y - viewport.panY) / viewport.zoom);
      return x >= 0 && y >= 0 && x < photo.width && y < photo.height ? { x, y, width: photo.width, height: photo.height } : null;
    };
    const part = (name: string) => loupe.querySelector<HTMLElement>(`[data-picker-loupe-${name}]`);
    const draw = () => {
      frame = 0;
      const at = surfacePoint();
      const photo = useEditorStore.getState().document;
      if (done || !at || !photo || !pointer) { hidePointerReadout(loupe); return; }
      if (patch?.document === photo && patchCovers(patch.pixels, at)) {
        const color = samplePatch(patch.pixels, at, size);
        const picked = color && pickableColor(color);
        const hex = picked ? rgbaToHex(picked) : null;
        const now = part('swatch'), was = part('before'), label = part('hex'), rgb = part('rgb'), name = part('name'), grid = part('grid');
        if (now) now.style.backgroundColor = hex ?? before;
        if (was) was.style.backgroundColor = before;
        if (label) label.textContent = hex?.toUpperCase() ?? TRANSPARENT;
        if (rgb) rgb.textContent = hex ? rgbReadout(hex) : '';
        if (name) name.textContent = hex ? colorName(hex) : '';
        if (grid instanceof HTMLCanvasElement) paintPickerLoupe(grid, patch.pixels, at, size, ink);
        placeBesidePointer(loupe, pointer);
        return;
      }
      const window = pickerSampleWindow(at.width, at.height, at.x, at.y, PICKER_PATCH_SIZE);
      if (reading || !window) return;
      reading = true;
      const { x, y, width: w, height: h } = window.rect;
      void compositor.readCompositeRegionPixelsSrgbAsync(photo, { x, y, w, h }).catch(() => null).then((pixels) => {
        reading = false;
        patch = pixels && { pixels: pickerPatch(pixels, window), document: photo };
        if (pixels) schedule();
      });
    };
    const schedule = () => { if (!frame && !done) frame = requestAnimationFrame(draw); };
    const follow = (event: MouseEvent) => {
      const box = host.getBoundingClientRect();
      pointer = { x: event.clientX - box.left, y: event.clientY - box.top };
      schedule();
    };

    /** Read again at the press itself: the loupe may still be a frame behind the pointer. */
    const sample = (): string | null => {
      const at = surfacePoint();
      const photo = useEditorStore.getState().document;
      const window = at && pickerSampleWindow(at.width, at.height, at.x, at.y, size);
      if (!at || !photo || !window) return null;
      try {
        const { x, y, width: w, height: h } = window.rect;
        const pixels = compositor.readCompositeRegionPixelsSrgb(photo, { x, y, w, h });
        const color = pixels && samplePatch(pickerPatch(pixels, window), at, size);
        const picked = color && pickableColor(color);
        return picked ? rgbaToHex(picked) : null;
      } catch {
        return null;
      }
    };
    const finish = (hex: string | null) => {
      if (done) return;
      done = true;
      publishSelectionOverlayActive('photo-color-pick', false);
      cancelAnimationFrame(frame);
      hidePointerReadout(loupe);
      sheet.remove();
      resizes.disconnect();
      unsubscribe();
      removeKey();
      window.removeEventListener('pointerdown', onPressOutside, true);
      signal.removeEventListener('abort', onAbort);
      resolve(hex);
    };
    const onAbort = () => finish(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Escape puts the eyedropper down; the picker it came from stays open.
      event.preventDefault();
      event.stopImmediatePropagation();
      finish(null);
    };
    const onPressOutside = (event: PointerEvent) => {
      if (event.target === sheet || event.target instanceof Element && event.target.closest(`[${PHOTO_PICK_CONTROL}]`)) return;
      finish(null);
    };
    // Keeps focus where it is, in the picker or an open text edit.
    sheet.addEventListener('mousedown', (event) => event.preventDefault());
    sheet.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      sheet.setPointerCapture(event.pointerId);
      follow(event);
    });
    sheet.addEventListener('pointermove', follow);
    sheet.addEventListener('pointerleave', () => { pointer = null; schedule(); });
    // On the click, not the release: a sheet gone by then would let the click fall through to the photo.
    sheet.addEventListener('click', (event) => {
      event.stopPropagation();
      follow(event);
      const hex = sample();
      if (hex) finish(hex);
    });
    sheet.addEventListener('wheel', (event) => {
      event.preventDefault();
      const target = host.querySelector('canvas') ?? host;
      target.dispatchEvent(new WheelEvent('wheel', event));
    }, { passive: false });
    const resizes = new ResizeObserver(place);
    resizes.observe(host);
    const unsubscribe = useEditorStore.subscribe((next, previous) => {
      if (!next.document || next.hubOpen || next.document.id !== previous.document?.id) finish(null);
      else if (next.viewport !== previous.viewport || next.document !== previous.document) schedule();
    });
    const removeKey = addCanvasKeyListener(window, 'keydown', onKey, {
      capture: true, runsBehindHub: 'Escape puts the photo eyedropper down; opening the Hub ends the pick and removes the listener',
    });
    window.addEventListener('pointerdown', onPressOutside, true);
    signal.addEventListener('abort', onAbort);
    place();
    publishSelectionOverlayActive('photo-color-pick', true);
    document.body.append(sheet);
  });
}
