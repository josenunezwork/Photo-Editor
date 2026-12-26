import { offeredExportFormat } from '@/lib/export/exportFormats';
import { lastExportOf, loadLastExportMetadata, loadLastExportPreset, saveLastExportPreset, type QuickExportPreset } from '@/lib/export/quickPresets';
import { firstExportOfSize } from '@/lib/export/sizeExports';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { gatherNotices, type NotificationPolicy } from '@/lib/platform/notifications';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { peekPublishedCanvasActions, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { repeatLastExport } from '@/ui/dialogs/quickExport';

import { EXPORT_SIZES_COPY as COPY } from './copy';
import { readPrints } from './pixelPrints';
import { openSizes, sizesBehind, updateSizes } from './updateSizes';

const NOTICE_KEY = 'export-sizes';
/** One card for the whole run, over whichever size is in front. */
const notice = (ending: NotificationPolicy['ending']): NotificationPolicy => ({ subject: { kind: 'application', key: NOTICE_KEY }, ending, replaceKey: NOTICE_KEY });
/** A size just brought to the front may still be loading. */
const ARRIVAL_WAIT_MS = 15_000;

const front = () => useDocumentTabsStore.getState().activeTabId;
const say: CanvasActions['showToast'] = (...words) => peekPublishedCanvasActions()?.showToast(...words);

/** How a size that never went out goes: as the one on screen does. */
interface Beside {
  readonly preset: QuickExportPreset;
  /** The author and the copyright written into it, which hold for the same picture in another size. */
  readonly values: ReturnType<typeof loadLastExportMetadata>;
}

/** Exports the size in front as Quick Export would, without its notices. The names of the files, and why one is missing. */
async function sendFront(repeat: typeof repeatLastExport, actions: CanvasActions, beside: Beside, signal: AbortSignal): Promise<{ sent: string[]; reason: string | null }> {
  const sent: string[] = [];
  let reason: string | null = null;
  await awaitPendingFullResolutionUpgrade(useEditorStore.getState().document!.id);
  const { document, documentReplacementEpoch: replacementEpoch } = useEditorStore.getState(), { id: documentId } = document!;
  const own = lastExportOf(documentId), values = loadLastExportMetadata({ documentId, replacementEpoch }) ?? beside.values;
  const preset = own && (own.scope ?? 'document') === 'document' ? own : { ...firstExportOfSize(beside.preset, offeredExportFormat(document!)), sourceName: document!.name };
  if (!saveLastExportPreset({ ...preset, withSizes: true }, values && { documentId, replacementEpoch, values }, documentId)) return { sent, reason: COPY.failed };
  await repeat({
    showToast: (message, tone) => { if (tone === 'error') reason = message; },
    exportCompositeWithMetadata: async (request) => {
      const result = await actions.exportCompositeWithMetadata({ ...request, signal, outcomeShown: true });
      if (result.status === 'download-requested') sent.push(result.fileName);
      return result;
    },
  }, () => { reason = COPY.hidden; }, undefined, true);
  return { sent, reason };
}

async function sendAll(): Promise<void> {
  const [{ repeatLastExport }, { tabsSettled }] = await Promise.all([import('@/ui/dialogs/quickExport'), import('@/ui/layout/stepPhoto')]);
  await tabsSettled(ARRIVAL_WAIT_MS);
  const first = front(), sizes = openSizes(), shown = sizes.find(({ isOpen }) => isOpen), documentId = shown?.document.id ?? '', preset = loadLastExportPreset(documentId);
  if (!shown || !preset) { say(COPY.left(0, sizes.map(({ title }) => title)), 'error', undefined, undefined, notice({ kind: 'dismissed' })); return; }
  const beside = { preset, values: loadLastExportMetadata({ documentId, replacementEpoch: useEditorStore.getState().documentReplacementEpoch }) };
  // The one on screen goes last: the person is back where they were, and what was set for it is what was last used.
  const order = [...sizes.filter((size) => size !== shown), shown];
  const stop = new AbortController(), sent: string[] = [], left: { layerName: string; message: string }[] = [];
  let said = null as string | null, last = first;
  const stopGathering = gatherNotices((message, tone, policy) => {
    if (policy.replaceKey === NOTICE_KEY || policy.ending.kind === 'condition') return false;
    if (tone !== 'success') said = message;
    return true;
  });
  try {
    for (const [at, { tabId, title }] of order.entries()) {
      if (stop.signal.aborted) break;
      said = null;
      say(COPY.sending(at + 1, order.length), 'info', { label: COPY.cancel, run: () => stop.abort() }, undefined, notice({ kind: 'condition', key: NOTICE_KEY }));
      if (front() !== tabId) { await tabsSettled(ARRIVAL_WAIT_MS); await peekPublishedCanvasActions()?.switchDocumentTab(tabId); }
      const actions = peekPublishedCanvasActions();
      if (front() !== tabId || !actions) { left.push({ layerName: title, message: said ?? COPY.notShown }); continue; }
      last = tabId;
      const result = await sendFront(repeatLastExport, actions, beside, stop.signal).catch(() => ({ sent: [], reason: COPY.failed }));
      sent.push(...result.sent);
      if (result.reason && !stop.signal.aborted) left.push({ layerName: title, message: said ?? result.reason });
    }
    // Stopped on the way, unless the person has gone to another photo themselves.
    if (front() === last && last !== first && first) { await tabsSettled(ARRIVAL_WAIT_MS); await peekPublishedCanvasActions()?.switchDocumentTab(first); }
  } finally {
    stopGathering();
    if (stop.signal.aborted) say(COPY.stopped(sent.length), 'info', undefined, undefined, notice({ kind: 'timed', delayMs: 4200 }));
    else if (left.length > 0) say(COPY.left(sent.length, left.map(({ layerName }) => layerName)), 'error', undefined, left, notice({ kind: 'dismissed' }));
    else say(COPY.sent(sent), 'success', undefined, undefined, notice({ kind: 'timed', delayMs: 6000 }));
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
    if (!found) await sendAll();
    else say(COPY.behind(found.behind.map(({ title }) => title)), 'info', {
      label: COPY.updateAndExport, run: () => { void exportSizes('update'); },
      second: { label: COPY.asTheyAre, run: () => { void exportSizes('leave'); } },
    }, undefined, notice({ kind: 'dismissed' }));
  } finally { running = false; }
  return true;
}
