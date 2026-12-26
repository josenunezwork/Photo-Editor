import { pixelCount } from '@/lib/document/sizeNews';
import { offeredExportFormat } from '@/lib/export/exportFormats';
import { ofSizes } from '@/lib/export/quickPresets';
import { sizeExports } from '@/lib/export/sizeExports';
import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { useSizeNews } from '@/lib/shell/anotherSizeState';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { ExportAllSizesButton } from './ExportAllSizesButton';
import { exportSizes } from './exportSizes';
import { readPrints } from './pixelPrints';
import { projectOfSizes } from './projectOfSizes';
import { openSizes, sizesBehind, updateSizes } from './updateSizes';
import { UpdateSizesButton } from './UpdateSizesButton';

/** A drag changes the picture with every frame, so it is looked at once the hand rests. */
const SOON_MS = 250;
/** Reading the pixels waits until nobody is painting. */
const REST_MS = 1200;
/** Larger layers are read when the sizes are updated. */
const MOST_PIXELS = 24_000_000;

/** Finds out what the open sizes of the picture on screen have for each other, for as long as it is one of them. */
export function watchSizes(actions: () => CanvasActions | null): () => void {
  let soon = 0, rest = 0;
  let reading: AbortController | null = null;
  const look = () => {
    const sizes = openSizes(), open = sizes.length > 1 ? sizes.map(({ document, isOpen, tabId }) => ({ tabId, documentId: document.id, name: document.name, isOpen, offered: offeredExportFormat(document) })) : [];
    if (JSON.stringify(open) !== JSON.stringify(useSizeNews.getState().open)) useSizeNews.setState({ open });
    const renderer = shopReadyPort()?.renderer();
    if (!renderer || useSizeNews.getState().updating) return;
    const found = sizesBehind(renderer), { behind, from } = useSizeNews.getState();
    const now = new Map(found?.behind.map(({ tabId, title }) => [tabId, title]));
    if (now.size === behind.size && [...now].every(([id, title]) => behind.get(id) === title) && found?.giver.tabId === from?.tabId && found?.giver.title === from?.title) return;
    useSizeNews.setState({ behind: now, from: found && { tabId: found.giver.tabId, title: found.giver.title } });
  };
  const read = async () => {
    const renderer = shopReadyPort()?.renderer(), sizes = openSizes(), open = sizes.find(({ isOpen }) => isOpen);
    if (!renderer || !open || sizes.length < 2 || useSizeNews.getState().updating || fullResolutionBlockReason(open.document.id)) return;
    const stop = new AbortController();
    reading = stop;
    await readPrints(renderer, open.document.layers.filter((layer) => pixelCount(layer) <= MOST_PIXELS), stop.signal).catch(() => false);
    if (!stop.signal.aborted) look();
  };
  const changed = () => {
    clearTimeout(soon); clearTimeout(rest);
    reading?.abort();
    soon = window.setTimeout(look, SOON_MS);
    rest = window.setTimeout(() => { void read(); }, REST_MS);
  };
  ofSizes.exports = {
    ...sizeExports((documentId) => openSizes().find(({ document }) => document.id === documentId)?.document.sizeLink?.size),
    sendAll: () => exportSizes('ask'), Button: ExportAllSizesButton,
  };
  useSizeNews.setState({ projectFor: projectOfSizes, UpdateButton: UpdateSizesButton, update: () => { const now = actions(); if (now) void updateSizes(now); } });
  const stops = [
    useEditorStore.subscribe((state, before) => { if (state.document !== before.document) changed(); }),
    useDocumentTabsStore.subscribe((state, before) => { if (state.tabs !== before.tabs || state.activeTabId !== before.activeTabId) changed(); }),
    useSizeNews.subscribe((state, before) => { if (before.updating && !state.updating) changed(); }),
  ];
  changed();
  return () => {
    for (const stop of stops) stop();
    clearTimeout(soon); clearTimeout(rest);
    reading?.abort();
    useSizeNews.setState({ open: [], behind: new Map(), from: null, update: null });
  };
}
