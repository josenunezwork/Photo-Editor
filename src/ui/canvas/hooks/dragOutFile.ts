import type { Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions, InteractiveExportRequest } from '@/ui/canvas/CanvasActionsContext';
import { getPlatformHost } from '@/lib/platform/host/platformHost';

import { beginFileDragOut, DOWNLOAD_URL_TYPE } from '@/lib/export/dragOut';
import { exportedNames, freeExportName } from '@/lib/export/exportedNames';
import { offeredExportFormat } from '@/lib/export/exportFormats';
import { loadLastExportMetadata, loadLastExportPreset, quickExportPpi, quickExportScale } from '@/lib/export/quickPresets';

/** A drop outside may still be reading the file after the photo has changed. */
const DROP_READ_MS = 60_000;
const BUSY_MS = 120;
const BUSY_LIMIT_MS = 600;
const UNFINISHED = 'Finish the change you are making on the photo first.';

export interface DragOutPicture {
  readonly blob: Blob;
  readonly fileName: string;
  readonly width: number;
  readonly height: number;
}

export type DragOutState =
  | { readonly kind: 'none' | 'making' }
  | { readonly kind: 'ready'; readonly file: DragOutPicture }
  | { readonly kind: 'refused'; readonly reason: string };

/** Named as the drag starts, not when the file is made: an export in between may have taken the name. */
const nameToDrag = ({ fileName, height, width }: DragOutPicture): string => freeExportName(fileName, (name) => [{ fileName: name, height, width }], exportedNames());

/** What the file shows. Choosing a layer or an area replaces the document but changes none of this. */
interface DragOutSource extends Pick<Document, 'id' | 'height' | 'layers' | 'lutAssets' | 'name' | 'revision' | 'width'> {
  readonly epoch: number;
  readonly layerId: string | null;
  /** The last export's settings, for the whole photo. */
  readonly settings: string;
}

const NONE: DragOutState = { kind: 'none' };

function readSource(layerId: string | null): DragOutSource | null {
  const { document, documentReplacementEpoch: epoch } = useEditorStore.getState();
  if (!document) return null;
  const { height, id, layers, lutAssets, name, revision, width } = document;
  return { epoch, height, id, layerId, layers, lutAssets, name, revision, settings: layerId === null ? JSON.stringify(loadLastExportPreset(id)) : '', width };
}

function sameSource(a: DragOutSource, b: DragOutSource | null): boolean {
  return b !== null && (Object.keys(a) as (keyof DragOutSource)[]).every((key) => a[key] === b[key]);
}

/** The whole photo as the last export wrote it; before any export, as the Export dialog would offer it. */
function photoRequest(document: Document, epoch: number): InteractiveExportRequest {
  const preset = loadLastExportPreset(document.id);
  if (!preset) {
    const format = offeredExportFormat(document);
    return { format, quality: 0.92, background: format === 'jpeg' || format === 'bmp' ? 'white' : 'transparent', metadataPolicy: 'strip-location', reduceToFit: true };
  }
  return {
    ...(preset.fileName && preset.sourceName === document.name ? { fileName: preset.fileName } : {}),
    background: preset.background, bitDepth: preset.bitDepth, format: preset.format, maxBytes: preset.maxBytes, quality: preset.quality,
    metadata: loadLastExportMetadata({ documentId: document.id, replacementEpoch: epoch }), metadataPolicy: preset.metadataPolicy,
    scale: quickExportScale(preset, document.width, document.height),
    ppi: quickExportPpi(preset, document.width, document.height, quickExportScale(preset, document.width, document.height)),
    ...(preset.size.kind === 'square' ? { squareSize: preset.size.pixels } : {}),
    reduceToFit: true,
  };
}

/**
 * One file made ahead of a drag, because a page must name it in the moment the drag starts. It lasts as long as what it
 * shows: `current` never answers with a file of an older photo.
 */
export class DragOutFile {
  private controller: AbortController | null = null;
  private source: DragOutSource | null = null;
  private held: DragOutState = NONE;
  private url: string | null = null;
  private dragged = false;

  constructor(private readonly onChange: (state: DragOutState) => void = () => undefined) {}

  /** Makes the file for the photo, or for one layer, unless it is made or being made. */
  prepare(actions: CanvasActions, layerId: string | null): void {
    const source = readSource(layerId);
    if (this.source && this.held.kind !== 'refused' && sameSource(this.source, source)) return;
    this.discard();
    if (!source) return;
    const controller = new AbortController();
    this.controller = controller;
    this.source = source;
    this.show({ kind: 'making' });
    void this.make(actions, source, controller.signal).catch((): DragOutState => NONE).then((state) => {
      if (controller.signal.aborted) return;
      if (state.kind !== 'ready') { this.source = null; }
      this.show(state);
    });
  }

  /** The file, if it still shows the photo, or the layer, as it is now. */
  current(layerId: string | null): DragOutPicture | null {
    return this.held.kind === 'ready' && this.source && sameSource(this.source, readSource(layerId)) ? this.held.file : null;
  }

  isReady(): boolean { return this.held.kind === 'ready'; }

  isStale(): boolean {
    return this.source !== null && !sameSource(this.source, readSource(this.source.layerId));
  }

  /** Puts the file on a drag as it starts. A browser fetches it at the drop, so its address outlives the drag. */
  attach(transfer: DataTransfer, file: DragOutPicture): void {
    this.url ??= URL.createObjectURL(file.blob);
    this.dragged = true;
    transfer.setData(DOWNLOAD_URL_TYPE, [file.blob.type || 'application/octet-stream', nameToDrag(file), this.url].join(':'));
    beginFileDragOut();
  }

  discard(): void {
    this.controller?.abort();
    this.controller = null;
    this.source = null;
    const { url } = this;
    if (url) window.setTimeout(() => URL.revokeObjectURL(url), this.dragged ? DROP_READ_MS : 0);
    this.url = null;
    this.dragged = false;
    if (this.held.kind !== 'none') this.show(NONE);
  }

  private show(state: DragOutState): void {
    this.held = state;
    this.onChange(state);
  }

  private async make(actions: CanvasActions, source: DragOutSource, signal: AbortSignal): Promise<DragOutState> {
    // A stroke ends in a moment; open text or an unfinished change may stay for minutes, and then says so.
    for (let waited = 0; actions.smallPhotoSource?.()?.isBusy(); waited += BUSY_MS) {
      if (waited >= BUSY_LIMIT_MS) return { kind: 'refused', reason: UNFINISHED };
      await new Promise((resolve) => { setTimeout(resolve, BUSY_MS); });
      if (signal.aborted) return NONE;
    }
    const { document } = useEditorStore.getState();
    if (!document || !sameSource(source, readSource(source.layerId))) return NONE;
    const layer = source.layerId === null ? null : findLayerById(document.layers, source.layerId);
    if (source.layerId !== null && !layer) return NONE;
    const taken: { file: DragOutPicture | null } = { file: null };
    const outcome = await actions.exportCompositeWithMetadata({
      ...(layer ? { background: 'transparent', fileName: layer.name, format: 'png', layerId: layer.id, metadataPolicy: 'strip-all', quality: 1, scope: 'active-layer' }
        : photoRequest(document, source.epoch)),
      signal,
      takeFile: (file) => { taken.file = file; },
    });
    if (taken.file) return { kind: 'ready', file: taken.file };
    return outcome.reason && sameSource(source, readSource(source.layerId)) ? { kind: 'refused', reason: outcome.reason } : NONE;
  }
}

/** The Mac app drags a real file. False in a browser, where the drag carries the file's address instead. */
export function startNativeFileDrag(file: DragOutPicture): boolean {
  if (getPlatformHost().files === null) return false;
  beginFileDragOut();
  const fileName = nameToDrag(file);
  void import('@/lib/platform/desktopDragOut').then(({ dragResultOut }) => dragResultOut(file.blob, fileName));
  return true;
}
