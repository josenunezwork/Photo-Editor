import { openDocumentTabs } from '@/lib/document/documentTabLabels';
import { offeredExportFormat } from '@/lib/export/exportFormats';
import type { ExportMetadata } from '@/lib/export/metadata';
import { lastExportOf, loadLastExportMetadata, loadLastExportPreset, saveLastExportPreset, type QuickExportPreset } from '@/lib/export/quickPresets';
import { firstExportOfSize } from '@/lib/export/sizeExports';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { gatherNotices, type NotificationPolicy } from '@/lib/platform/notifications';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { peekPublishedCanvasActions, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { repeatLastExport } from '@/ui/dialogs/quickExport';
import { tabsSettled } from '@/ui/layout/stepPhoto';

import { EXPORT_OPEN_PHOTOS_COPY as PHOTO_COPY, EXPORT_SIZES_COPY as COPY } from './copy';
import { readPrints } from './pixelPrints';
import { openSizes, sizesBehind, updateSizes, type OpenSize } from './updateSizes';

const SIZES_NOTICE_KEY = 'export-sizes';
const PHOTOS_NOTICE_KEY = 'export-open-photos';
/** One card for the whole run, over whichever tab is in front. */
const notice = (key: string, ending: NotificationPolicy['ending']): NotificationPolicy => ({ subject: { kind: 'application', key }, ending, replaceKey: key });
/** A tab just brought to the front may still be loading. */
const ARRIVAL_WAIT_MS = 15_000;

const front = () => useDocumentTabsStore.getState().activeTabId;
const say: CanvasActions['showToast'] = (...words) => peekPublishedCanvasActions()?.showToast(...words);

/** Captured at the moment "Export All N Photos" is pressed, before closing the dialog or loading this chunk. */
export interface OpenPhotosExportRequest {
  readonly frontTabId: string;
  readonly frontDocumentId: string | null;
  readonly frontReplacementEpoch: number;
  readonly preset: QuickExportPreset;
  readonly authored?: ExportMetadata;
}

/** What the photo on screen was set to before the run moved through the tabs. */
interface Beside {
  readonly preset: QuickExportPreset;
  /** Author and copyright of the photo on screen: kept across its tab switch, and shared only among sizes of one picture. */
  readonly values: ReturnType<typeof loadLastExportMetadata>;
}

interface RunCopy {
  readonly sending: (at: number, of: number) => string;
  readonly sent: (photos: number, files: readonly string[]) => string;
  readonly left: (photos: number, files: readonly string[], titles: readonly string[], partial: readonly string[]) => string;
  readonly stopped: (photos: number, files: readonly string[]) => string;
  readonly cancel: string;
  readonly hidden: string;
  readonly notShown: string;
  readonly failed: string;
}

interface RunRule {
  readonly noticeKey: string;
  /** True for linked sizes (each size remembers its own export); false for open photos (never clobber other tabs' presets). */
  readonly saveEach: boolean;
  /** Lower lossy quality per photo so each fits `maxBytes` without crushing simpler photos or failing larger ones. */
  readonly fitQualityToLimit: boolean;
  readonly presetFor: (document: Document, beside: Beside, isFront: boolean) => QuickExportPreset;
  readonly valuesFor: (documentId: string, replacementEpoch: number, beside: Beside, isFront: boolean) => ReturnType<typeof loadLastExportMetadata>;
}

const SIZES_COPY: RunCopy = {
  ...COPY,
  sent: (_photos, files) => COPY.sent(files),
  left: (_photos, files, titles, partial) => COPY.left(files.length, [...partial, ...titles]),
  stopped: (_photos, files) => COPY.stopped(files.length),
};

const PHOTOS_COPY: RunCopy = {
  ...PHOTO_COPY,
  sent: (photos) => PHOTO_COPY.sent(photos),
  left: (photos, _files, titles, partial) => PHOTO_COPY.left(photos, titles, partial),
  stopped: (photos, files) => PHOTO_COPY.stopped(photos, files.length),
};

const SIZES_RULE: RunRule = {
  noticeKey: SIZES_NOTICE_KEY,
  saveEach: true,
  fitQualityToLimit: false,
  presetFor: (document, beside) => {
    const own = lastExportOf(document.id);
    const preset = own && (own.scope ?? 'document') === 'document'
      ? own
      : { ...firstExportOfSize(beside.preset, offeredExportFormat(document)), sourceName: document.name };
    return { ...preset, withSizes: true };
  },
  valuesFor: (documentId, replacementEpoch, beside) => loadLastExportMetadata({ documentId, replacementEpoch }) ?? beside.values,
};

const PHOTOS_RULE: RunRule = {
  noticeKey: PHOTOS_NOTICE_KEY,
  saveEach: false,
  fitQualityToLimit: true,
  presetFor: (document, beside, isFront) => {
    const { withSizes: _withSizes, fileName, sourceName, ...settings } = beside.preset;
    return isFront
      ? { ...settings, ...(fileName ? { fileName } : {}), ...(sourceName ? { sourceName } : {}) }
      : { ...settings, sourceName: document.name };
  },
  // Author and copyright typed for one photo belong to it alone; switching tabs bumps replacementEpoch, so the front photo keeps its own.
  valuesFor: (documentId, replacementEpoch, beside, isFront) =>
    (isFront ? beside.values : loadLastExportMetadata({ documentId, replacementEpoch })),
};

/** Every open tab that holds a document, in tab order. */
export function openPhotos(): OpenSize[] {
  const { activeTabId, tabs } = useDocumentTabsStore.getState();
  return openDocumentTabs(tabs, activeTabId, useEditorStore.getState().document);
}

/** Exports the photo in front as Quick Export would, without its notices. The names of the files, and why one is missing. */
async function sendFront(
  repeat: typeof repeatLastExport,
  actions: CanvasActions,
  beside: Beside,
  isFront: boolean,
  expectedTabId: string,
  expectedDocumentId: string,
  rule: RunRule,
  copy: RunCopy,
  signal: AbortSignal,
): Promise<{ sent: string[]; reason: string | null; fittedQuality?: number }> {
  const sent: string[] = [];
  let reason: string | null = null;
  let fittedQuality: number | undefined;
  if (signal.aborted) return { sent, reason: null };
  await awaitPendingFullResolutionUpgrade(expectedDocumentId);
  if (signal.aborted) return { sent, reason: null };
  const { document, documentReplacementEpoch: replacementEpoch } = useEditorStore.getState();
  if (front() !== expectedTabId || !document || document.id !== expectedDocumentId) return { sent, reason: copy.notShown };
  const { id: documentId } = document;
  const values = rule.valuesFor(documentId, replacementEpoch, beside, isFront);
  const preset = rule.presetFor(document, beside, isFront);
  if (rule.saveEach && !saveLastExportPreset(preset, values && { documentId, replacementEpoch, values }, documentId)) return { sent, reason: copy.failed };
  await repeat({
    showToast: (message, tone) => { if (tone === 'error') reason = message; },
    exportCompositeWithMetadata: async (request) => {
      const result = await actions.exportCompositeWithMetadata({ ...request, signal, outcomeShown: true });
      if (result.status === 'download-requested') {
        if (sent.length === 0 && result.fittedQuality !== undefined) fittedQuality = result.fittedQuality;
        sent.push(result.fileName);
      }
      return result;
    },
  }, () => { reason = copy.hidden; }, undefined, true, rule.saveEach ? undefined : {
    preset,
    metadata: values,
    fitQualityToLimit: rule.fitQualityToLimit,
  });
  return { sent, reason, fittedQuality };
}

async function sendAll(listTargets: () => OpenSize[], copy: RunCopy, rule: RunRule, request?: OpenPhotosExportRequest): Promise<void> {
  const { repeatLastExport } = await import('@/ui/dialogs/quickExport');
  await tabsSettled(ARRIVAL_WAIT_MS);
  const targets = listTargets();
  const first = request?.frontTabId ?? front();
  const shown = targets.find(({ tabId }) => tabId === first);
  const documentId = shown?.document.id ?? request?.frontDocumentId ?? '';
  const preset = request?.preset ?? loadLastExportPreset(documentId);
  if ((!shown && !request) || !preset || targets.length === 0) {
    say(copy.left(0, [], targets.map(({ title }) => title), []), 'error', undefined, undefined, notice(rule.noticeKey, { kind: 'dismissed' }));
    return;
  }
  const values = request
    ? request.authored
    : loadLastExportMetadata({ documentId, replacementEpoch: useEditorStore.getState().documentReplacementEpoch });
  const beside: Beside = { preset, values };
  // The one on screen goes last: the person is back where they were, and what was set for it is what was last used.
  const order = shown ? [...targets.filter((target) => target !== shown), shown] : [...targets];
  const stop = new AbortController(), sent: string[] = [];
  const left: { layerName: string; message: string }[] = [], partial: { layerName: string; message: string }[] = [];
  let said = null as string | null, last = front(), completed = 0;
  let frontExported = false, frontFittedQuality: number | undefined;
  const stopGathering = gatherNotices((message, tone, policy) => {
    if (policy.replaceKey === rule.noticeKey || policy.ending.kind === 'condition') return false;
    if (tone !== 'success') said = message;
    return true;
  });
  try {
    for (const [at, target] of order.entries()) {
      if (stop.signal.aborted) break;
      const { document, tabId, title } = target;
      said = null;
      say(copy.sending(at + 1, order.length), 'info', { label: copy.cancel, run: () => stop.abort() }, undefined, notice(rule.noticeKey, { kind: 'condition', key: rule.noticeKey }));
      if (front() !== tabId) {
        await tabsSettled(ARRIVAL_WAIT_MS);
        if (stop.signal.aborted) break;
        await peekPublishedCanvasActions()?.switchDocumentTab(tabId);
      }
      if (stop.signal.aborted) break;
      const actions = peekPublishedCanvasActions();
      if (front() !== tabId || !actions || useEditorStore.getState().document?.id !== document.id) {
        if (!stop.signal.aborted) left.push({ layerName: title, message: said ?? copy.notShown });
        continue;
      }
      last = tabId;
      const isFront = target === shown;
      const result = await sendFront(repeatLastExport, actions, beside, isFront, tabId, document.id, rule, copy, stop.signal)
        .catch(() => ({ sent: [], reason: copy.failed, fittedQuality: undefined }));
      sent.push(...result.sent);
      if (isFront && result.sent.length > 0) {
        frontExported = true;
        frontFittedQuality = result.fittedQuality;
      }
      if (result.sent.length > 0 && !result.reason) completed += 1;
      else if (result.reason && !stop.signal.aborted) {
        const issue = { layerName: title, message: said ?? result.reason };
        if (result.sent.length > 0) partial.push(issue);
        else left.push(issue);
      }
    }
    // Stopped on the way, unless the person has gone to another photo themselves.
    const firstStillOpen = Boolean(first && useDocumentTabsStore.getState().tabs.some(({ id }) => id === first));
    if (front() === last && last !== first && first && firstStillOpen) {
      await tabsSettled(ARRIVAL_WAIT_MS);
      await peekPublishedCanvasActions()?.switchDocumentTab(first);
    }
    // Persist Last used once for the front photo after at least one download was requested, never touching linked-size presets.
    if (!rule.saveEach && sent.length > 0 && documentId) {
      const { withSizes: _withSizes, ...baseFront } = beside.preset;
      const topQuality = baseFront.wantedQuality ?? baseFront.quality;
      const savedPreset: QuickExportPreset = frontExported && baseFront.maxBytes !== undefined
        ? frontFittedQuality !== undefined && frontFittedQuality < topQuality
          ? { ...baseFront, quality: frontFittedQuality, wantedQuality: topQuality }
          : { ...baseFront, quality: topQuality, wantedQuality: undefined }
        : baseFront;
      const state = useEditorStore.getState();
      const replacementEpoch = state.document?.id === documentId
        ? state.documentReplacementEpoch
        : request?.frontReplacementEpoch ?? state.documentReplacementEpoch;
      saveLastExportPreset(
        savedPreset,
        beside.values ? { documentId, replacementEpoch, values: beside.values } : undefined,
        documentId,
        { rememberSize: false },
      );
    }
  } finally {
    stopGathering();
    const issues = [...partial, ...left];
    if (stop.signal.aborted) say(copy.stopped(completed, sent), 'info', undefined, undefined, notice(rule.noticeKey, { kind: 'timed', delayMs: 4200 }));
    else if (issues.length > 0) say(copy.left(completed, sent, left.map(({ layerName }) => layerName), partial.map(({ layerName }) => layerName)), 'error', undefined, issues, notice(rule.noticeKey, { kind: 'dismissed' }));
    else say(copy.sent(completed, sent), 'success', undefined, undefined, notice(rule.noticeKey, { kind: 'timed', delayMs: 6000 }));
  }
}

let running = false;
/**
 * Sends every open size of the picture on screen, each the way it last went out, and goes through the tabs as Save All
 * does. Where sizes lack a change, `update` brings them up to date first; `ask`, or an update that did not reach them all,
 * leaves the choice to the person. `false` when no other size is open.
 */
export async function exportSizes(lacking: 'ask' | 'leave' | 'update'): Promise<boolean> {
  const actions = peekPublishedCanvasActions(), port = shopReadyPort(), renderer = port?.renderer();
  if (openSizes().length < 2) return false;
  if (running || !actions || !renderer) return true;
  if (port!.editIsActive()) { actions.showToast(COPY.busy, 'refused'); return true; }
  running = true;
  try {
    // A stroke still being written is a change the others may lack.
    flushPendingRasterCommit();
    await readPrints(renderer, useEditorStore.getState().document!.layers);
    if (lacking === 'update' && sizesBehind(renderer)) await updateSizes(actions);
    const found = lacking === 'leave' ? null : sizesBehind(renderer);
    if (!found) await sendAll(openSizes, SIZES_COPY, SIZES_RULE);
    else say(COPY.behind(found.behind.map(({ title }) => title)), 'info', {
      label: COPY.updateAndExport, run: () => { void exportSizes('update'); },
      second: { label: COPY.asTheyAre, run: () => { void exportSizes('leave'); } },
    }, undefined, notice(SIZES_NOTICE_KEY, { kind: 'dismissed' }));
  } finally { running = false; }
  return true;
}

/**
 * Sends every open photo with the settings of the Export window, going through the tabs as Save All does and returning
 * to the photo that was in front. `false` when fewer than two photos are open.
 */
export async function exportOpenPhotos(request?: OpenPhotosExportRequest): Promise<boolean> {
  const actions = peekPublishedCanvasActions(), port = shopReadyPort();
  if (openPhotos().length < 2) return false;
  if (running || !actions) return true;
  if (port?.editIsActive()) { actions.showToast(PHOTO_COPY.busy, 'refused'); return true; }
  running = true;
  try {
    flushPendingRasterCommit();
    await sendAll(openPhotos, PHOTOS_COPY, PHOTOS_RULE, request);
  } finally { running = false; }
  return true;
}
