import type { Compositor } from '@/engine/Compositor';
import type { Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type CompletedDocumentResourceCommandOptions } from '@/state/editorStore';
import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';

export type ProjectMethodResourcePort = Pick<Compositor, 'uploadAndVerifyPixelsToLayerChecked' | 'disposeLayerResource' | 'invalidate'> & {
  uploadMaskDataTopDown(layerId: string, width: number, height: number, data: Float32Array): void;
};

/** Called at Keep, never during staging. Sources stay intact; framing is a transform and tone stays nodes. */
export function applyProjectMethodCandidate(candidate: LocalMethodCandidate, before: Document, renderer: ProjectMethodResourcePort,
  options?: CompletedDocumentResourceCommandOptions) {
  if (useEditorStore.getState().document !== before) return null;
  if (before.selection || before.layers.some(layer => layer.visible && layer.locked)) throw new Error('Unlock the photo and clear its selection first.');
  const c = candidate, n = c.source.width * c.source.height;
  const width = c.width, height = c.height, sourceWidth = c.source.width, sourceHeight = c.source.height;
  if (c.source.rgba.length !== n * 4 || c.mask.length !== n || c.shadowAlpha && c.shadowAlpha.length !== n
    || !Number.isSafeInteger(c.width) || !Number.isSafeInteger(c.height) || c.width < 1 || c.height < 1
    || !Number.isFinite(c.transform.scale) || c.transform.scale <= 0 || !c.background) throw new Error('Invalid method candidate resources.');
  const background = createRasterLayer({ name: 'Background', width: c.width, height: c.height });
  const subject = createRasterLayer({ name: 'Subject', width: c.source.width, height: c.source.height,
    offset: { x: c.transform.translateX, y: c.transform.translateY }, hasMask: true });
  subject.effects = structuredClone([...c.effects]);
  subject.size = { w: c.source.width * c.transform.scale, h: c.source.height * c.transform.scale };
  const shadow = c.shadowAlpha ? createRasterLayer({ name: 'Contact shadow', width: c.source.width, height: c.source.height,
    offset: { ...subject.offset }, hasMask: true }) : null;
  if (shadow) shadow.size = { ...subject.size };
  const ids = [background.id, ...(shadow ? [shadow.id] : []), subject.id];
  let retained: { background: Uint8Array; source: Uint8Array; mask: Float32Array; shadowPixels: Uint8Array | null; shadowMask: Float32Array | null } | null;
  const backgroundPixels = new Uint8Array(c.width * c.height * 4);
  const backgroundRgba = new Uint8Array([...c.background, 255]);
  for (let i = 0; i < c.width * c.height; i++) backgroundPixels.set(backgroundRgba, i * 4);
  const shadowPixels = shadow ? new Uint8Array(n * 4) : null;
  if (shadowPixels) for (let i = 0; i < n; i++) shadowPixels[i * 4 + 3] = 255;
  retained = { background: backgroundPixels, source: c.source.rgba.slice(), mask: Float32Array.from(c.mask, v => v / 255),
    shadowPixels, shadowMask: c.shadowAlpha ? Float32Array.from(c.shadowAlpha, v => v / 255) : null };
  const after: Document = { ...before, width: c.width, height: c.height, activeLayerId: subject.id,
    layers: [...before.layers.map(layer => ({ ...layer, visible: false })), background, ...(shadow ? [shadow] : []), subject] };
  const dispose = () => { for (const id of ids) renderer.disposeLayerResource(id); renderer.invalidate(); };
  const upload = () => {
    if (!retained) throw new Error('Method command resources were retired.');
    if (!renderer.uploadAndVerifyPixelsToLayerChecked(background.id, width, height, retained.background)
      || !renderer.uploadAndVerifyPixelsToLayerChecked(subject.id, sourceWidth, sourceHeight, retained.source)) throw new Error('Method pixels could not be verified.');
    renderer.uploadMaskDataTopDown(subject.id, sourceWidth, sourceHeight, retained.mask);
    if (shadow && retained.shadowPixels && retained.shadowMask) {
      if (!renderer.uploadAndVerifyPixelsToLayerChecked(shadow.id, sourceWidth, sourceHeight, retained.shadowPixels)) throw new Error('Method shadow could not be verified.');
      renderer.uploadMaskDataTopDown(shadow.id, sourceWidth, sourceHeight, retained.shadowMask);
    }
    renderer.invalidate();
  };
  const memoryBytes = retained.background.byteLength + retained.source.byteLength + retained.mask.byteLength
    + (retained.shadowPixels?.byteLength ?? 0) + (retained.shadowMask?.byteLength ?? 0);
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
