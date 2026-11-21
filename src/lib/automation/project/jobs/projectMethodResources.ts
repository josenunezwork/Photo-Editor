import { prepareProjectMethodNativePixels, type ProjectMethodNativePixels } from './projectMethodNativePixels';
import type { Compositor } from '@/engine/Compositor';
import type { Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type CompletedDocumentResourceCommandOptions } from '@/state/editorStore';
import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import { estimateProjectSnapshotBytes, MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES } from '@/lib/library/projectDocuments';

export type ProjectMethodResourcePort = Pick<Compositor, 'uploadAndVerifyPixelsToLayerChecked' | 'disposeLayerResource' | 'invalidate'> & {
  uploadMaskDataTopDown(layerId: string, width: number, height: number, data: Float32Array): void;
};

interface ResultLayout {
  readonly width: number;
  readonly height: number;
  readonly hasShadow: boolean;
  readonly source: { readonly width: number; readonly height: number };
  readonly logo?: {
    readonly width: number;
    readonly height: number;
    readonly box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  } | null;
}

export function projectMethodResultDocument(before: Document, layout: ResultLayout,
  transform?: LocalMethodCandidate['transform'], effects?: LocalMethodCandidate['effects']) {
  const { width, height, source, hasShadow } = layout;
  const background = createRasterLayer({ name: COPY.background, width, height });
  const offset = transform ? { x: transform.translateX, y: transform.translateY } : { x: 0, y: 0 };
  const subject = createRasterLayer({ name: COPY.subject, width: source.width, height: source.height, offset, hasMask: true });
  if (effects) subject.effects = structuredClone([...effects]);
  if (transform) subject.size = { w: source.width * transform.scale, h: source.height * transform.scale };
  let shadow = hasShadow ? createRasterLayer({ name: COPY.shadow, width: source.width, height: source.height, offset, hasMask: true }) : null;
  if (shadow) shadow.size = { ...subject.size };
  const logo = layout.logo
    ? createRasterLayer({ name: COPY.logo, width: layout.logo.width, height: layout.logo.height, offset: { x: layout.logo.box.x, y: layout.logo.box.y } })
    : null;
  if (logo && layout.logo && (layout.logo.box.width !== layout.logo.width || layout.logo.box.height !== layout.logo.height)) {
    logo.size = { w: layout.logo.box.width, h: layout.logo.box.height };
  }
  const hidden = before.layers.map(layer => ({ ...layer, visible: false }));
  const document: Document = { ...before, width, height, activeLayerId: subject.id,
    layers: [...hidden, background, ...(shadow ? [shadow] : []), subject, ...(logo ? [logo] : [])] };
  let shadowAtOutputSize = false;
  // Two native-size planes for a black shadow can put an otherwise editable camera photo over the limit.
  // Its visible coverage can live on the output grid while the subject and original stay at native size.
  if (shadow && source.width * source.height > width * height
    && estimateProjectSnapshotBytes(document, 'editable') > MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES) {
    shadowAtOutputSize = true;
    shadow = createRasterLayer({ name: COPY.shadow, width, height, hasMask: true });
    document.layers = [...hidden, background, shadow, subject, ...(logo ? [logo] : [])];
  }
  return { document, background, subject, shadow, logo, shadowAtOutputSize };
}

/** Sample the translated, linearly filtered mask at the same output pixel centers as the compositor. */
function renderShadowMask(alpha: Uint8Array, c: LocalMethodCandidate): Float32Array {
  const { width, height, source, transform: { scale, translateX, translateY } } = c;
  const mask = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const sy = (y + 0.5 - translateY) / scale;
    if (sy < 0 || sy >= source.height) continue;
    const v = Math.max(0, Math.min(source.height - 1, sy - 0.5));
    const y0 = Math.floor(v), y1 = Math.min(y0 + 1, source.height - 1), fy = v - y0;
    for (let x = 0; x < width; x += 1) {
      const sx = (x + 0.5 - translateX) / scale;
      if (sx < 0 || sx >= source.width) continue;
      const u = Math.max(0, Math.min(source.width - 1, sx - 0.5));
      const x0 = Math.floor(u), x1 = Math.min(x0 + 1, source.width - 1), fx = u - x0;
      const top = alpha[y0 * source.width + x0]! * (1 - fx) + alpha[y0 * source.width + x1]! * fx;
      const bottom = alpha[y1 * source.width + x0]! * (1 - fx) + alpha[y1 * source.width + x1]! * fx;
      mask[y * width + x] = (top * (1 - fy) + bottom * fy) / 255;
    }
  }
  return mask;
}

/** Called at Keep, never during staging. Sources stay intact; framing is a transform and tone stays nodes. */
export function applyProjectMethodCandidate(candidate: LocalMethodCandidate, before: Document, renderer: ProjectMethodResourcePort,
  options?: CompletedDocumentResourceCommandOptions, preparedPixels?: ProjectMethodNativePixels) {
  if (useEditorStore.getState().document !== before) return null;
  if (before.selection || before.layers.some(layer => layer.visible && layer.locked)) throw new Error(COPY.unlock);
  const c = candidate, n = c.source.width * c.source.height;
  const width = c.width, height = c.height, sourceWidth = c.source.width, sourceHeight = c.source.height;
  if (c.deferredRaster || c.source.rgba.length !== n * 4 || c.mask.length !== n || c.shadowAlpha && c.shadowAlpha.length !== n
    || !Number.isSafeInteger(c.width) || !Number.isSafeInteger(c.height) || c.width < 1 || c.height < 1
    || !Number.isFinite(c.transform.scale) || c.transform.scale <= 0 || !c.background
    || (c.logo && (!Number.isSafeInteger(c.logo.width) || !Number.isSafeInteger(c.logo.height) || c.logo.width < 1 || c.logo.height < 1
      || c.logo.rgba.length !== c.logo.width * c.logo.height * 4
      || !c.logo.box || c.logo.box.width !== c.logo.width || c.logo.box.height !== c.logo.height
      || !Number.isFinite(c.logo.box.x) || !Number.isFinite(c.logo.box.y)
      || c.logo.box.x < 0 || c.logo.box.y < 0 || c.logo.box.x + c.logo.width > c.width || c.logo.box.y + c.logo.height > c.height))) {
    throw new Error(COPY.invalidResources);
  }
  const { document: after, background, subject, shadow, logo, shadowAtOutputSize } =
    projectMethodResultDocument(before, { ...c, hasShadow: c.shadowAlpha !== null }, c.transform, c.effects);
  const shadowWidth = shadowAtOutputSize ? width : sourceWidth;
  const shadowHeight = shadowAtOutputSize ? height : sourceHeight;
  const ids = [background.id, ...(shadow ? [shadow.id] : []), subject.id, ...(logo ? [logo.id] : [])];
  let retained: { background: Uint8Array; source: Uint8Array; mask: Float32Array; shadowPixels: Uint8Array | null; shadowMask: Float32Array | null; logoPixels: Uint8Array | null } | null;
  const backgroundPixels = new Uint8Array(c.width * c.height * 4);
  const backgroundRgba = new Uint8Array([...c.background, 255]);
  for (let i = 0; i < c.width * c.height; i++) backgroundPixels.set(backgroundRgba, i * 4);
  const shadowPixels = shadow ? new Uint8Array(shadowWidth * shadowHeight * 4) : null;
  if (shadowPixels) for (let i = 3; i < shadowPixels.length; i += 4) shadowPixels[i] = 255;
  const native = preparedPixels ?? prepareProjectMethodNativePixels(c);
  retained = { background: backgroundPixels, source: native.foreground.slice(), mask: native.alpha.slice(),
    shadowPixels, shadowMask: c.shadowAlpha
      ? shadowAtOutputSize ? renderShadowMask(c.shadowAlpha, c) : Float32Array.from(c.shadowAlpha, v => v / 255)
      : null,
    logoPixels: c.logo ? c.logo.rgba.slice() : null };
  const dispose = () => { for (const id of ids) renderer.disposeLayerResource(id); renderer.invalidate(); };
  const upload = () => {
    if (!retained) throw new Error(COPY.retiredResources);
    if (!renderer.uploadAndVerifyPixelsToLayerChecked(background.id, width, height, retained.background)
      || !renderer.uploadAndVerifyPixelsToLayerChecked(subject.id, sourceWidth, sourceHeight, retained.source)) throw new Error(COPY.pixelsUnverified);
    renderer.uploadMaskDataTopDown(subject.id, sourceWidth, sourceHeight, retained.mask);
    if (shadow && retained.shadowPixels && retained.shadowMask) {
      if (!renderer.uploadAndVerifyPixelsToLayerChecked(shadow.id, shadowWidth, shadowHeight, retained.shadowPixels)) throw new Error(COPY.shadowUnverified);
      renderer.uploadMaskDataTopDown(shadow.id, shadowWidth, shadowHeight, retained.shadowMask);
    }
    if (logo && retained.logoPixels) {
      if (!renderer.uploadAndVerifyPixelsToLayerChecked(logo.id, c.logo!.width, c.logo!.height, retained.logoPixels)) throw new Error(COPY.pixelsUnverified);
    }
    renderer.invalidate();
  };
  const memoryBytes = retained.background.byteLength + retained.source.byteLength + retained.mask.byteLength
    + (retained.shadowPixels?.byteLength ?? 0) + (retained.shadowMask?.byteLength ?? 0) + (retained.logoPixels?.byteLength ?? 0);
  try {
    upload();
    const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(COPY.keep, before, after, upload, dispose, [], memoryBytes,
      { ...options, disposeRetainedSnapshots: () => { retained = null; options?.disposeRetainedSnapshots?.(); } });
    if (!witness) { dispose(); retained = null; return null; }
    return { witness, before, after: useEditorStore.getState().document!, command: useEditorStore.getState().history.undoStack.at(-1)! };
  } catch (error) {
    if (useEditorStore.getState().document === before) { dispose(); retained = null; }
    throw error;
  }
}
