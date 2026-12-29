import { openDocumentTabs } from '@/lib/document/documentTabLabels';
import type { PrintPhotoItem } from '@/lib/export/printPlan';
import { runPrintWorker } from '@/lib/export/printRenderClient';
import { isLibraryThumbnailReference, storedThumbnailMimeType } from '@/lib/library/documentThumbnailStore';
import { readLibraryThumbnailRecords } from '@/lib/library/libraryDb';
import { isAnyLinkedSource, readLinkedFile } from '@/lib/library/linkedSource';
import { loadProjectDocuments } from '@/lib/library/projectDocumentAccess';
import { projectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

export interface OpenProjectLinkRef { readonly projectId: string; readonly refId: string; readonly projectCreatedAt?: number; }
export interface PrintableProjectContext {
  readonly project: LibraryProject;
  readonly chosenRefs: readonly LibraryDocumentRef[];
  readonly allRefs: readonly LibraryDocumentRef[];
  readonly openDocRefId: string | null;
}

/** Discovers the Hub project, open-document linked project, or selected-photos project for Print. */
export function resolvePrintableProjectContext(openDocLink?: OpenProjectLinkRef | null): PrintableProjectContext | null {
  const { hubProjectId, projects } = useLibraryStore.getState();
  const openDoc = useEditorStore.getState().document;
  const linkMatches = (p: LibraryProject, l: OpenProjectLinkRef) =>
    p.id === l.projectId && (l.projectCreatedAt === undefined || p.createdAt === l.projectCreatedAt);
  const matchingRef = (p: LibraryProject) => {
    if (openDocLink && linkMatches(p, openDocLink)) return p.documents.find((r) => r.source.kind !== 'placeholder' && r.id === openDocLink.refId);
    return openDoc ? p.documents.find((r) => r.source.kind !== 'placeholder' && r.id === openDoc.id) : undefined;
  };
  const project = (hubProjectId ? projects.find((p) => p.id === hubProjectId) : undefined)
    ?? (openDocLink ? projects.find((p) => linkMatches(p, openDocLink)) : undefined)
    ?? projects.find((p) => projectPhotoSelection(p.id).length > 0)
    ?? (openDoc ? projects.find((p) => Boolean(matchingRef(p))) : undefined);
  if (!project) return null;
  const allRefs = project.documents.filter((r) => r.source.kind !== 'placeholder');
  if (allRefs.length === 0) return null;
  const selected = new Set(projectPhotoSelection(project.id));
  return { project, chosenRefs: selected.size > 0 ? allRefs.filter((r) => selected.has(r.id)) : [], allRefs, openDocRefId: matchingRef(project)?.id ?? null };
}

export const projectRefsToPrintItems = (refs: readonly LibraryDocumentRef[]): readonly PrintPhotoItem[] =>
  refs.map((r) => ({ id: r.id, name: r.title, widthPx: Math.max(1, r.width), heightPx: Math.max(1, r.height) }));

export interface OpenTabPrintEntry {
  readonly item: PrintPhotoItem;
  readonly tabId: string;
  readonly documentId: string;
  readonly preview: string | null;
}

/** Every open document tab in strip order, ready for multi-page Print and Save PDF. */
export function openTabPrintEntries(): readonly OpenTabPrintEntry[] {
  const { activeTabId, tabs } = useDocumentTabsStore.getState();
  const activeDoc = useEditorStore.getState().document;
  const tabById = new Map(tabs.map((tab) => [tab.id, tab] as const));
  return openDocumentTabs(tabs, activeTabId, activeDoc).map(({ document, tabId, title }) => {
    const tab = tabById.get(tabId);
    const preview = tab?.preview && (tab.previewRevision === undefined || tab.previewRevision === document.revision) ? tab.preview : null;
    return {
      tabId,
      documentId: document.id,
      preview,
      item: { id: document.id, name: title, widthPx: Math.max(1, document.width), heightPx: Math.max(1, document.height) },
    };
  });
}

/** Reads an inactive open tab's composited picture at the requested print/preview cap, honoring Cancel. */
export async function resolveOpenTabPhotoBlob(
  tabId: string,
  actions: CanvasActions | null,
  options: { readonly maxEdge?: number; readonly format?: 'png' | 'jpeg'; readonly quality?: number; readonly signal?: AbortSignal } = {},
): Promise<Blob | null> {
  if (!actions?.photoLayouts || options.signal?.aborted) return null;
  const read = await actions.photoLayouts.readPhotos([tabId], options.signal, {
    ...(options.maxEdge !== undefined ? { maxEdge: options.maxEdge } : {}),
    ...(options.format !== undefined ? { format: options.format } : {}),
    ...(options.quality !== undefined ? { quality: options.quality } : {}),
  });
  if (options.signal?.aborted) return null;
  return read.files[0] ?? null;
}

/** Decodes a local `data:` URL in memory (zero network). */
export function dataUrlToBlob(dataUrl: string): Blob | null {
  const comma = dataUrl.startsWith('data:') ? dataUrl.indexOf(',') : -1;
  if (comma < 0) return null;
  const header = dataUrl.slice(5, comma), payload = dataUrl.slice(comma + 1), isB64 = header.endsWith(';base64');
  const mime = (isB64 ? header.slice(0, -7) : header) || 'image/png';
  try {
    if (!isB64) return new Blob([decodeURIComponent(payload)], { type: mime });
    const bin = atob(payload), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

/** Reads a project photo into a local Blob on-device, honouring cancellation. */
export async function resolveProjectPhotoBlob(ref: LibraryDocumentRef, options?: { readonly signal?: AbortSignal; readonly prompt?: boolean }): Promise<Blob | null> {
  const signal = options?.signal;
  if (signal?.aborted) return null;
  if (isAnyLinkedSource(ref.source)) {
    const read = await readLinkedFile(ref.source, { mustBe: ref, prompt: options?.prompt ?? true, ...(signal ? { stillWanted: () => !signal.aborted } : {}) });
    if (signal?.aborted || !read.ok) return null;
    if (/^image\/(jpeg|png|webp)$/u.test(read.file.type)) return read.file;
    // HEIC, TIFF, camera RAW and layered files come back as a full-size picture the browser can draw.
    const file = await (await import('@/lib/library/bulkIngest')).localProjectFilePreview(read.file);
    return signal?.aborted ? null : file;
  }
  if (ref.source.kind !== 'snapshot') return null;
  const mod = await loadProjectDocuments();
  if (signal?.aborted) return null;
  const file = await mod.projectDocumentToFile(ref);
  return signal?.aborted ? null : file;
}

/** Shows stored thumbnails at once, then reads the photos themselves: all of them when `sharp`, else only those without a thumbnail. */
export async function loadProjectPreviewBlobs(
  refs: readonly LibraryDocumentRef[],
  { maxEdge, onBatch, sharp, signal }: { readonly maxEdge: number; readonly sharp: boolean; readonly signal: AbortSignal; readonly onBatch?: (batch: Readonly<Record<string, Blob>>, from: 'thumbnail' | 'photo') => void },
): Promise<{ readonly blobs: Readonly<Record<string, Blob>>; readonly failedIds: readonly string[] }> {
  const blobs: Record<string, Blob> = {}, failedIds: string[] = [];
  if (refs.length === 0 || signal.aborted) return { blobs, failedIds };

  const idbRefs: { readonly id: string; readonly ref: string }[] = [];
  for (const r of refs) {
    if (!r.thumbnail) continue;
    if (r.thumbnail.startsWith('data:')) { const b = dataUrlToBlob(r.thumbnail); if (b) blobs[r.id] = b; }
    else if (isLibraryThumbnailReference(r.thumbnail)) idbRefs.push({ id: r.id, ref: r.thumbnail });
  }
  if (idbRefs.length > 0) {
    const records = await readLibraryThumbnailRecords(idbRefs.map((e) => e.ref)).catch(() => null);
    if (signal.aborted) return { blobs, failedIds };
    if (records) for (const e of idbRefs) { const rec = records.get(e.ref); if (rec) blobs[e.id] = new Blob([rec.bytes], { type: storedThumbnailMimeType(rec) }); }
  }
  if (Object.keys(blobs).length > 0) onBatch?.({ ...blobs }, 'thumbnail');

  const wanted = sharp ? refs : refs.filter((r) => !blobs[r.id]);
  if (wanted.length === 0 || signal.aborted) return { blobs, failedIds };
  const items: { readonly photoId: string; readonly blob: Blob }[] = [];
  for (const r of wanted) {
    if (signal.aborted) return { blobs, failedIds };
    const blob = await resolveProjectPhotoBlob(r, { signal, prompt: false }).catch(() => null);
    if (signal.aborted) return { blobs, failedIds };
    if (blob) items.push({ photoId: r.id, blob }); else if (!blobs[r.id]) failedIds.push(r.id);
  }
  if (items.length === 0 || signal.aborted) return { blobs, failedIds };
  const reply = await runPrintWorker({ kind: 'proof-previews', items, maxEdge, paperProof: false, shadowLift: false, paperStock: 'matt' }, 'previews-ready', signal).catch(() => null);
  if (signal.aborted) return { blobs, failedIds };
  if (reply) { Object.assign(blobs, reply.blobs); if (Object.keys(reply.blobs).length > 0) onBatch?.(reply.blobs, 'photo'); }
  else for (const item of items) if (!blobs[item.photoId]) failedIds.push(item.photoId);
  return { blobs, failedIds };
}
