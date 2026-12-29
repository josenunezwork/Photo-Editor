import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseCreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import {
  analysePhotoStatistics,
  safeTemperaturePermille,
  safeTintPermille,
} from '@/lib/automation/agent/creativePartner/photoStatistics';
import {
  safeNegativeExposureMilliEv,
  safePositiveExposureMilliEv
} from '@/lib/automation/agent/creativePartner/photoCorrection';
import { uprightImageSource } from '@/lib/image/uprightImageSource';
import { loadProjectDocuments } from '@/lib/library/projectDocumentAccess';
import type { LibraryProject } from '@/lib/library/types';
import {
  measureProductToneSample,
  planSetToneMatch,
  productToneGroup,
  toneAdjustmentToShaderControls,
  type ProductToneSample,
} from '@/lib/marketplace/toneMatch';
import { LayersLeftOutError, unseenLosses, type UnseenLoss } from '@/lib/project/layersLeftOut';
import type { Document } from '@/model/Document';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { savedRevertFileFor } from '@/ui/canvas/hooks/savedRevertSource';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { linkedFileHandle, readLinkedFile } from '@/lib/library/linkedSource';
import { projectEditorSession } from '@/ui/projects/projectEditorSession';
import { getProjectDocumentLink, projectDocumentLink, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { ASK_SET_COPY as COPY } from './askSetCopy';
import { ASK_COPY } from './askCopy';

const MATCH_SAMPLE_MAX_EDGE = 256;
const MATCH_MAX_PEERS = 16;

function downsampleRgba(
  rgba: Uint8Array | Uint8ClampedArray,
  srcW: number,
  srcH: number,
  maxEdge: number,
): { readonly width: number; readonly height: number; readonly data: Uint8Array } {
  const longest = Math.max(srcW, srcH);
  if (longest <= maxEdge) {
    return {
      width: srcW,
      height: srcH,
      data: rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength),
    };
  }
  const scale = maxEdge / longest;
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(srcH - 1, Math.floor(((y + 0.5) * srcH) / height));
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(srcW - 1, Math.floor(((x + 0.5) * srcW) / width));
      const sp = (sy * srcW + sx) * 4;
      const dp = (y * width + x) * 4;
      data[dp] = rgba[sp]!;
      data[dp + 1] = rgba[sp + 1]!;
      data[dp + 2] = rgba[sp + 2]!;
      data[dp + 3] = rgba[sp + 3]!;
    }
  }
  return { width, height, data };
}

async function decodeFileSample(
  file: File,
  maxEdge: number,
): Promise<{ readonly width: number; readonly height: number; readonly data: Uint8Array } | null> {
  if (typeof createImageBitmap !== 'function') return null;
  const bitmap = await createImageBitmap(await uprightImageSource(file));
  try {
    const longest = Math.max(bitmap.width, bitmap.height);
    const scale = longest > maxEdge ? maxEdge / longest : 1;
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0, width, height);
        const img = ctx.getImageData(0, 0, width, height);
        return { width, height, data: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength) };
      }
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, width, height);
    const img = ctx.getImageData(0, 0, width, height);
    return { width, height, data: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength) };
  } finally {
    bitmap.close();
  }
}

/**
 * Opens for preview only; the look and Library publication wait for the sheet's Keep. That Keep saves photos nobody has seen
 * in their tabs, so a file whose layers cannot all be read is refused. `shown`: the person stays in the tab, where saving it
 * without them is their choice.
 */
export async function openAskSetProjectPhoto(project: LibraryProject, refId: string, actions: CanvasActions, { shown = false }: { readonly shown?: boolean } = {}) {
  const ref = project.documents.find(item => item.id === refId);
  if (!ref || ref.source.kind === 'placeholder') throw new Error(COPY.loadFailed);
  const tabs = useDocumentTabsStore.getState();
  const existing = projectEditorSession(project.id, refId, tabs.tabs, tabs.activeTabId, useEditorStore.getState().document);
  if (existing) {
    await actions.switchDocumentTab(existing.tabId);
    const document = useEditorStore.getState().document;
    if (document !== existing.document) throw new Error(COPY.changed);
    return { id: existing.tabId, name: ref.title, document, projectRefId: ref.id };
  }
  const before = useEditorStore.getState().document;
  let opened: boolean;
  let loss: UnseenLoss | null = null;
  if (ref.source.kind === 'snapshot') opened = (await actions.openLibrarySnapshotInTab(ref.source.tileDocumentId, ref.title, { preserveHubOnOpen: true })).opened;
  else {
    const read = await readLinkedFile(ref.source, { mustBe: ref, prompt: true });
    if (!read.ok) throw 'error' in read ? read.error : new Error(COPY.loadFailed);
    if (!shown) {
      const { readUnseenLoss } = await import('@/ui/canvas/hooks/layeredFile');
      loss = await readUnseenLoss(read.file, useEditorStore.getState().resourceBridge?.maxTextureSize ?? 0);
    }
    opened = (await actions.openFileByMode(read.file, 'open', { preserveHubOnOpen: true }, linkedFileHandle(ref.source))).opened;
  }
  const document = useEditorStore.getState().document;
  const tabId = useDocumentTabsStore.getState().activeTabId;
  if (!opened || !document || document === before || !tabId || useDocumentTabsStore.getState().tabs.find(tab => tab.id === tabId)?.session?.document !== document) throw new Error(COPY.capacity);
  const saved = savedRevertFileFor(document.id);
  if (!shown && saved?.kind === 'photoshop' && saved.isOnePicture) {
    await actions.closeDocumentTab(tabId);
    throw new LayersLeftOutError();
  }
  rememberProjectDocumentLink(document.id, projectDocumentLink(project.id, ref, document.revision, project.createdAt));
  if (loss) unseenLosses.set(document.id, loss);
  return { id: tabId, name: ref.title, document, projectRefId: ref.id };
}

export type OpenNextAskPhotoResult =
  | Readonly<{ status: 'opened'; title: string; documentId: string }>
  | Readonly<{ status: 'last'; projectName: string | null }>
  | Readonly<{ status: 'failed' }>;

/**
 * Opens the next photo in the linked project (or switches to the next open tab when unlinked)
 * without closing or mutating the current tab.
 */
export async function openNextAskPhoto(actions: CanvasActions): Promise<OpenNextAskPhotoResult> {
  const currentDoc = useEditorStore.getState().document;
  const link = currentDoc ? getProjectDocumentLink(currentDoc.id) : null;
  if (link) {
    const project = useLibraryStore.getState().projects.find(item => item.id === link.projectId) ?? null;
    if (project) {
      const validDocs = project.documents.filter(ref => ref.source.kind !== 'placeholder');
      const currentIndex = validDocs.findIndex(ref => ref.id === link.refId);
      if (currentIndex >= 0) {
        const nextRef = validDocs[currentIndex + 1];
        if (!nextRef) return { status: 'last', projectName: project.name };
        try {
          const opened = await openAskSetProjectPhoto(project, nextRef.id, actions, { shown: true });
          return { status: 'opened', title: opened.name, documentId: opened.document.id };
        } catch {
          return { status: 'failed' };
        }
      }
    }
  }
  const tabsState = useDocumentTabsStore.getState();
  const docTabs = tabsState.tabs.filter(tab => tab.kind === 'document' && tab.session?.document);
  const currentTabIndex = docTabs.findIndex(tab => tab.id === tabsState.activeTabId);
  if (currentTabIndex < 0 || currentTabIndex + 1 >= docTabs.length) {
    return { status: 'last', projectName: null };
  }
  const nextTab = docTabs[currentTabIndex + 1]!;
  try {
    await actions.switchDocumentTab(nextTab.id);
    const nextDoc = useEditorStore.getState().document;
    if (!nextDoc) return { status: 'failed' };
    return { status: 'opened', title: nextTab.title, documentId: nextDoc.id };
  } catch {
    return { status: 'failed' };
  }
}

export type MatchPhotoToOthersPlan =
  | Readonly<{ status: 'no-peers'; sourceName: string | null }>
  | Readonly<{ status: 'already-matched' | 'limited'; sourceName: string | null; groupName: string }>
  | Readonly<{ status: 'ready'; sourceName: string | null; groupName: string; operations: readonly CreativeAssignmentOperationValueV1[] }>;

export function describeMatchPhotoToOthers(plan: MatchPhotoToOthersPlan): string {
  if (plan.status === 'no-peers') return ASK_COPY.matchNoPeers(plan.sourceName);
  const peers = ASK_COPY.matchPeerGroup(plan.groupName, plan.sourceName);
  if (plan.status !== 'ready') {
    return plan.status === 'already-matched' ? ASK_COPY.matchAlready(peers) : ASK_COPY.matchLimited(peers);
  }
  const axes: string[] = [];
  for (const operation of plan.operations) {
    if (operation.kind === 'exposure') axes.push('brightness');
    if (operation.kind === 'temperature') {
      if (operation.temperaturePermille !== 0) axes.push('warmth');
      if (operation.tintPermille !== 0) axes.push('tint');
    }
  }
  return ASK_COPY.matchDraft(axes, peers);
}

/**
 * Measures the open photo against the other photos in its linked project (or other open tabs)
 * on this device via `planSetToneMatch`, returning bounded exposure and white-balance deltas
 * ready to draft without touching History.
 */
export async function planMatchPhotoToOthers(
  document: Document,
  actions: CanvasActions,
): Promise<MatchPhotoToOthersPlan> {
  const link = getProjectDocumentLink(document.id);
  const project = link ? useLibraryStore.getState().projects.find(item => item.id === link.projectId) ?? null : null;
  const tabsState = useDocumentTabsStore.getState();
  const sourceName = project?.name ?? null;
  const title = project?.documents.find(ref => ref.id === link?.refId)?.title
    ?? tabsState.tabs.find(tab => tab.id === tabsState.activeTabId)?.title ?? document.name;
  // Reuse the catalogue's SKU grouping. Co-membership in a mixed project does not identify peers.
  const fileName = (name: string) => name.split('/').at(-1) ?? name;
  const group = productToneGroup(fileName(title));
  const noPeers = { status: 'no-peers', sourceName } as const;
  if (!group) return noPeers;
  const groupName = fileName(title).slice(0, group.length - 'sku:'.length);
  const groupInfo = { sourceName, groupName };
  const matchesGroup = (name: string) => productToneGroup(fileName(name)) === group;
  const sampleCurrent = async (): Promise<{ readonly width: number; readonly height: number; readonly data: Uint8Array } | null> => {
    if (actions.sampleAskSetDocument) {
      try { return await actions.sampleAskSetDocument(document, MATCH_SAMPLE_MAX_EDGE); } catch { /* fall through */ }
    }
    if (actions.sampleMergedPixels) {
      try {
        const sampled = await actions.sampleMergedPixels(MATCH_SAMPLE_MAX_EDGE);
        if (sampled) {
          return {
            width: sampled.width,
            height: sampled.height,
            data: new Uint8Array(sampled.data.buffer, sampled.data.byteOffset, sampled.data.byteLength),
          };
        }
      } catch { /* fall through */ }
    }
    return null;
  };

  const currentPixels = await sampleCurrent();
  if (!currentPixels) return noPeers;
  const currentSample = measureProductToneSample({
    id: 'current',
    width: currentPixels.width,
    height: currentPixels.height,
    rgba: currentPixels.data,
    includeInSetMedian: false,
  });
  if (currentSample.subjectLuminance === null) return noPeers;
  const currentStats = analysePhotoStatistics(currentPixels.data, undefined, {
    width: currentPixels.width,
    height: currentPixels.height,
  });

  const peerSamples: ProductToneSample[] = [];

  if (project && link) {
    const others = project.documents.filter(ref => ref.id !== link.refId && ref.source.kind !== 'placeholder' && matchesGroup(ref.title));
    const step = others.length > MATCH_MAX_PEERS ? others.length / MATCH_MAX_PEERS : 1;
    const picked = Array.from(
      { length: Math.min(MATCH_MAX_PEERS, others.length) },
      (_, index) => others[Math.min(others.length - 1, Math.floor(index * step))]!,
    );
    let loader: Awaited<ReturnType<typeof loadProjectDocuments>> | null = null;
    for (const ref of picked) {
      try {
        const openSession = projectEditorSession(project.id, ref.id, tabsState.tabs, tabsState.activeTabId, document);
        let pixels: { readonly width: number; readonly height: number; readonly data: Uint8Array } | null = null;
        if (openSession && actions.sampleAskSetDocument) {
          pixels = await actions.sampleAskSetDocument(openSession.document, MATCH_SAMPLE_MAX_EDGE);
        } else if (ref.source.kind === 'snapshot') {
          loader ??= await loadProjectDocuments();
          const comp = await loader.loadProjectDocumentComposite(ref.source.tileDocumentId);
          if (comp) pixels = downsampleRgba(comp.data, comp.width, comp.height, MATCH_SAMPLE_MAX_EDGE);
        } else if (ref.source.kind === 'handle') {
          const read = await readLinkedFile(ref.source, { mustBe: ref, prompt: true });
          if (!read.ok && 'error' in read) throw read.error;
          if (read.ok) pixels = await decodeFileSample(read.file, MATCH_SAMPLE_MAX_EDGE);
        }
        if (pixels) {
          peerSamples.push(
            measureProductToneSample({
              id: ref.id,
              width: pixels.width,
              height: pixels.height,
              rgba: pixels.data,
              includeInSetMedian: true,
            }),
          );
        }
      } catch {
        // Skip unreadable peers so one damaged file never blocks matching against the rest.
      }
    }
  } else {
    const otherTabs = tabsState.tabs.filter(
      tab => tab.kind === 'document' && tab.id !== tabsState.activeTabId && tab.session?.document && matchesGroup(tab.title),
    );
    if (!actions.sampleAskSetDocument) return noPeers;
    for (const tab of otherTabs.slice(0, MATCH_MAX_PEERS)) {
      const peerDoc = tab.session?.document;
      if (!peerDoc) continue;
      try {
        const pixels = await actions.sampleAskSetDocument(peerDoc, MATCH_SAMPLE_MAX_EDGE);
        peerSamples.push(
          measureProductToneSample({
            id: tab.id,
            width: pixels.width,
            height: pixels.height,
            rgba: pixels.data,
            includeInSetMedian: true,
          }),
        );
      } catch {
        // Skip tabs that cannot be sampled right now.
      }
    }
  }

  const measuredPeers = peerSamples.filter(peer => peer.subjectLuminance !== null);
  if (measuredPeers.length === 0) return noPeers;
  const plan = planSetToneMatch([...measuredPeers, currentSample], {
    matchWhiteBalance: currentSample.neutralSource !== 'identity' && measuredPeers.every(peer => peer.neutralSource !== 'identity'),
    scope: 'whole-set',
  });
  const adjustment = plan.adjustments.get('current');
  if (!adjustment || adjustment.identity) {
    return { status: 'already-matched', ...groupInfo };
  }

  const controls = toneAdjustmentToShaderControls(adjustment);
  const operations: CreativeAssignmentOperationValueV1[] = [];
  if (Math.abs(controls.exposureMilliEv) >= 20) {
    const safeExp = currentStats
      ? controls.exposureMilliEv > 0
        ? safePositiveExposureMilliEv(currentStats.safeHighlightByte, controls.exposureMilliEv)
        : safeNegativeExposureMilliEv(currentStats.safeShadowByte, controls.exposureMilliEv)
      : controls.exposureMilliEv;
    if (Math.abs(safeExp) >= 20) {
      const parsed = parseCreativeAssignmentOperationValueV1({
        kind: 'exposure',
        exposureMilliEv: safeExp,
      });
      if (parsed) operations.push(parsed);
    }
  }
  if (Math.abs(controls.temperaturePermille) >= 15 || Math.abs(controls.tintPermille) >= 15) {
    const safeTint = currentStats
      ? safeTintPermille(currentStats, controls.tintPermille)
      : controls.tintPermille;
    const safeTemp = currentStats
      ? safeTemperaturePermille(currentStats, controls.temperaturePermille, safeTint)
      : controls.temperaturePermille;
    if (Math.abs(safeTemp) >= 15 || Math.abs(safeTint) >= 15) {
      const parsed = parseCreativeAssignmentOperationValueV1({
        kind: 'temperature',
        temperaturePermille: safeTemp,
        tintPermille: safeTint,
      });
      if (parsed) operations.push(parsed);
    }
  }

  if (operations.length === 0) {
    return { status: 'limited', ...groupInfo };
  }
  return { status: 'ready', ...groupInfo, operations: Object.freeze(operations) };
}
