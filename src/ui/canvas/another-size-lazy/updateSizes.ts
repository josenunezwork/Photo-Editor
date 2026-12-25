import type { Compositor } from '@/engine/Compositor';
import { planAnotherSize } from '@/lib/document/sameInAnotherSize';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { linkHavingGiven, linkWithNews, newsFor, printMask, type PixelPrints, type SizeInHand, type SizeNews } from '@/lib/document/sizeNews';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { operationNotificationPolicy, shownEverywhere } from '@/lib/platform/notifications';
import { useSizeNews } from '@/lib/shell/anotherSizeState';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { renderTextToPixels } from '@/lib/text/text';
import { drawnOnPhoto } from '@/lib/vector/shapeSourcePlan';
import { renderVectorToPixels } from '@/lib/vector/vector';
import type { Document } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { registerCommandBottomEvictionResources, type Command } from '@/state/history';
import { noteSizeUpdate, type StepHolds } from '@/state/parkedTabCommands';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { acquireDocumentResourceVisit, pageInactiveDocument } from '@/ui/canvas/hooks/documentTabPaging';

import { lookAtPicture, movedMask, type PictureInHand } from './anotherSize';
import { SIZE_NEWS_COPY as COPY } from './copy';
import { printsOf, readPrints, rememberPrints, sizeInHand } from './pixelPrints';
import { needsLayingOut, sizeWithNews, type LaidOut, type ToDraw } from './sizeWithNews';

type NoticeActions = Pick<CanvasActions, 'refreshTabPictures' | 'showToast'>;
export interface OpenSize { readonly tabId: string; readonly title: string; readonly document: Document; readonly isOpen: boolean }
export interface SizesBehind { readonly giver: OpenSize; readonly behind: readonly OpenSize[] }

/** Long enough to look through the tabs before deciding; the pointer or focus on the card holds it longer. */
const UNDO_ALL_MS = 30_000;
const NOTICE_KEY = 'update-sizes';
/** A texture of a layer, and its mask, on the graphics card. */
const LAYER_BYTES = 8, MASK_BYTES = 4;

/** The open pictures that are sizes of the one on screen, itself included. */
export function openSizes(): OpenSize[] {
  const { activeTabId, tabs } = useDocumentTabsStore.getState(), shown = useEditorStore.getState().document;
  const family = shown?.sizeLink?.family;
  if (!family) return [];
  const sizes = tabs.flatMap((tab) => {
    const isOpen = tab.id === activeTabId, document = isOpen ? shown : tab.session?.document;
    return document?.sizeLink?.family === family ? [{ tabId: tab.id, title: (tab.displayTitle ?? tab.title).replace(/\.[a-z0-9]{2,8}$/iu, ''), document, isOpen }] : [];
  });
  // Beside its poster, "Mill Poster Square" is the Square.
  return sizes.map((size) => { const whole = sizes.find(({ title }) => size.title.startsWith(title + ' ')); return whole ? { ...size, title: size.title.slice(whole.title.length + 1) } : size; });
}

const settled = (news: readonly SizeNews[]) => news.filter(({ kind }) => kind !== 'both');

/** The sizes a change has not reached, and the one that has it: the picture on screen, or else one that has something for it. */
export function sizesBehind(renderer: Compositor): SizesBehind | null {
  const sizes = openSizes(), open = sizes.find(({ isOpen }) => isOpen);
  if (!open || sizes.length < 2) return null;
  const has = (giver: OpenSize, size: OpenSize) => settled(newsFor(sizeInHand(renderer, giver.document), sizeInHand(renderer, size.document))).length > 0;
  for (const giver of [open, ...sizes.filter((size) => size !== open && has(size, open))]) {
    const behind = sizes.filter((size) => size !== giver && has(giver, size));
    if (behind.length > 0) return { giver, behind };
  }
  return null;
}

/** The document in a tab as it is now: the store's own for the one on screen, whose tab may lag it by a render. */
function documentIn(tabId: string): Document | null {
  const { activeTabId, tabs } = useDocumentTabsStore.getState();
  return tabId === activeTabId ? useEditorStore.getState().document : tabs.find(({ id }) => id === tabId)?.session?.document ?? null;
}

const layerIn = (document: Document, id: string) => document.layers.find((layer) => layer.id === id)!;
const load = async (renderer: Compositor, layers: readonly Layer[]) => { for (const { id } of layers) await renderer.resources.hydrateLayerResource(id); };

/** Draws what a new document needs into textures of its own, and says what they show. Everything it reads is loaded by now. */
function draw(renderer: Compositor, toDraw: readonly ToDraw[], next: Document, giver: Document, receiver: Document, made: string[]): Map<string, PixelPrints> {
  const prints = new Map<string, PixelPrints>();
  const sourceOf = (id: string) => ({ layer: [...giver.layers, ...receiver.layers].find((layer) => layer.id === id)!, from: giver.layers.some((layer) => layer.id === id) ? giver : receiver });
  for (const { layerId, mask, picture } of toDraw) {
    const layer = layerIn(next, layerId), { h, w } = layerSourceSize(layer);
    made.push(layerId);
    if (picture === 'own') {
      const pixels = layer.text ? renderTextToPixels(layer.text, w, h) : drawnOnPhoto(renderVectorToPixels, layer)(layer.vector!, w, h);
      renderer.resources.createLayerSourceTexture(layer);
      renderer.uploadPixelsToLayer(layerId, w, h, new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength));
    } else if (picture) renderer.duplicateLayerTexture(picture.of, { ...layer, hasMask: false });
    else renderer.resources.createLayerSourceTexture(layer);
    let maskPrint = '';
    if (mask) {
      const { from, layer: source } = sourceOf(mask.of), read = renderer.readMaskPixelsSrgb(source);
      if (!read) throw new Error('A layer mask could not be read.');
      const placed = mask.map ? movedMask(read, source, mask.map, from, next) : read;
      const data = new Float32Array(w * h);
      // A mask is as large as its layer; one from a layer of another size is stretched with it.
      for (let y = 0; y < h; y += 1) {
        const row = Math.min(placed.height - 1, Math.floor((y + 0.5) * placed.height / h)) * placed.width;
        for (let x = 0; x < w; x += 1) data[y * w + x] = placed.data[(row + Math.min(placed.width - 1, Math.floor((x + 0.5) * placed.width / w))) * 4]! / 255;
      }
      renderer.resources.uploadMaskDataTopDown(layerId, w, h, data);
      maskPrint = printMask({ width: w, height: h, data: Uint8Array.from({ length: w * h * 4 }, (_, at) => Math.round(data[at >> 2]! * 255)) });
    }
    const known = picture && picture !== 'own' ? printsOf(renderer, sourceOf(picture.of).layer)?.picture : '';
    // What nobody has read yet is read when it is next looked at.
    if (known !== undefined) { prints.set(layerId, { picture: known, mask: maskPrint }); rememberPrints(renderer, layerId, prints.get(layerId)!); }
  }
  renderer.invalidate();
  return prints;
}

/** The pictures a step replaced go when it can no longer be undone, the ones it made when it can no longer be redone. */
function holds(before: Document, after: Document, made: readonly string[]): { readonly memoryBytes: number; readonly old: readonly string[]; readonly dispose: () => void; readonly free: (id: string) => void } {
  const still = new Set(after.layers.map(({ id }) => id)), old = before.layers.filter((layer) => !still.has(layer.id) && (layer.type === 'raster' || layer.hasMask));
  let undoLost = false;
  const free = (id: string) => { shopReadyPort()?.renderer()?.disposeLayerResource(id); };
  return {
    memoryBytes: old.reduce((sum, layer) => { const { h, w } = layerSourceSize(layer); return sum + w * h * (LAYER_BYTES + (layer.hasMask ? MASK_BYTES : 0)); }, 0),
    old: old.map(({ id }) => id),
    // History frees the replaced ones right after this when Undo is what is lost.
    dispose: () => queueMicrotask(() => { if (!undoLost) made.forEach(free); }),
    free: (id) => { undoLost = true; if (id) free(id); },
  };
}

interface Step { readonly tabId: string; readonly title: string; readonly command: Command; readonly documentId: string }
type Refusal = string;

function commit(renderer: Compositor, size: OpenSize, before: Document, after: Document, made: readonly string[], label: string): Command | null {
  const held = holds(before, after, made), store = useEditorStore.getState();
  if (!size.isOpen) {
    const ids = renderer.resources.documentResourceIds(before.id) ?? before.layers.map(({ id }) => id);
    renderer.resources.rememberDocumentResourceIds(before.id, [...new Set([...ids, ...made])]);
    const kept: StepHolds = { dispose: held.dispose, memoryBytes: held.memoryBytes, bottomEvictionResources: { ids: ['', ...held.old], disposeId: held.free } };
    return store.commitToParkedTab(size.tabId, label, (now) => (now === before ? after : now), kept);
  }
  if (store.document !== before || !store.commitDocumentChange(label, before, after)) return null;
  const command = useEditorStore.getState().history.undoStack.at(-1) ?? null;
  if (command) {
    noteSizeUpdate(command);
    command.dispose = held.dispose;
    command.memoryBytes = held.memoryBytes;
    registerCommandBottomEvictionResources(command, ['', ...held.old], held.free);
  }
  return command;
}

/** Brings the news to one size, as one step of its own History. Null when it had it all along, a sentence when it cannot take it. */
async function bring(renderer: Compositor, giver: SizeInHand, stillSo: () => boolean, look: () => Promise<PictureInHand>, size: OpenSize, label: string): Promise<Step | Refusal | null> {
  const before = documentIn(size.tabId);
  if (!before?.sizeLink) return COPY.closed;
  await awaitPendingFullResolutionUpgrade(before.id);
  const mine = sizeInHand(renderer, before);
  const pixelsOf = (news: readonly SizeNews[]) => [...new Set(news.flatMap((item) => (item.kind === 'part' && (item.part === 'picture' || item.part === 'mask' || item.to.hasMask) ? [item.to] : [])))];
  let news = settled(newsFor(giver, mine));
  // A picture painted on here must not be taken for an untouched one.
  await load(renderer, pixelsOf(news));
  await readPrints(renderer, pixelsOf(news));
  news = settled(newsFor(giver, mine));
  if (news.length === 0) return null;
  const { fit } = before.sizeLink;
  let laid: LaidOut | null = null;
  if (needsLayingOut(news)) {
    const { boxOf, look: ground, photoGround, startFit } = await look();
    laid = { boxOf, plan: planAnotherSize(giver.document, before, !photoGround ? 'stretch' : fit === 'stretch' ? startFit : fit, boxOf, ground) };
  }
  if (!stillSo() || documentIn(size.tabId) !== before) return COPY.changed;
  // Nothing below waits: what is read here is what the step is made from.
  const { document, toDraw } = sizeWithNews(giver, mine, news, laid, renderer.caps.maxTextureSize);
  const { history } = size.isOpen ? useEditorStore.getState() : useDocumentTabsStore.getState().tabs.find(({ id }) => id === size.tabId)!.session!;
  const admission = admitDocumentByteGrowth({ beforeDocument: before, afterDocument: document, historyBytes: history.estimatedMemoryBytes, history });
  if (!admission.admitted) return admission.refusal.message;
  const made: string[] = [];
  let command: Command | null = null;
  try {
    const prints = draw(renderer, toDraw, document, giver.document, before, made);
    const link = linkWithNews(giver, mine, { document, link: document.sizeLink!, pixels: (layer) => prints.get(layer.id) ?? printsOf(renderer, layer) }, news);
    command = commit(renderer, size, before, { ...document, sizeLink: link }, made, label);
  } finally {
    if (!command) for (const id of made) renderer.disposeLayerResource(id);
  }
  return command ? { tabId: size.tabId, title: size.title, command, documentId: before.id } : COPY.changed;
}

function takeBack({ command, tabId }: Step): boolean {
  const store = useEditorStore.getState();
  return tabId === useDocumentTabsStore.getState().activeTabId ? store.undoExpectedCommand(command).code === 'undone' : store.undoInParkedTab(tabId, command);
}

/** Whether the step still stands in its picture: a person may have undone it there, or closed the tab. */
function stillStands({ command, tabId }: Step): boolean {
  const { activeTabId, tabs } = useDocumentTabsStore.getState();
  const history = tabId === activeTabId ? useEditorStore.getState().history : tabs.find(({ id }) => id === tabId)?.session?.history;
  return history?.undoStack.includes(command) ?? false;
}

function undoAll(steps: readonly Step[], message: string, actions: NoticeActions): void {
  const { busy, transitioning } = useDocumentTabsStore.getState();
  if (busy || transitioning || useSizeNews.getState().updating) {
    actions.showToast(COPY.wait, 'refused');
    // The press took the card away, so the offer is made again.
    show(steps, message, [], actions);
    return;
  }
  const standing = steps.filter(stillStands);
  const undone = standing.filter((step) => { try { return takeBack(step); } catch { return false; } });
  actions.showToast(COPY.takenBack(undone.map(({ title }) => title), standing.length - undone.length), undone.length > 0 || standing.length === 0 ? 'success' : 'refused');
  void actions.refreshTabPictures?.(undone.map(({ tabId }) => tabId));
}

function show(steps: readonly Step[], message: string, refused: readonly string[], actions: NoticeActions): void {
  actions.showToast(message, 'success', { label: steps.length > 1 ? COPY.undoAll : COPY.undo, run: () => undoAll(steps, message, actions) }, refused.map((line) => ({ message: line })),
    { ...shownEverywhere(operationNotificationPolicy(null, 'success'), NOTICE_KEY), ending: { kind: 'timed', delayMs: UNDO_ALL_MS }, replaceKey: NOTICE_KEY });
}

/** One press: what one size has goes to every other open one that lacks it. A size that cannot take it is named, and the others go on. */
export async function updateSizes(actions: NoticeActions): Promise<void> {
  const port = shopReadyPort(), renderer = port?.renderer();
  if (!renderer || useSizeNews.getState().updating) return;
  if (port!.editIsActive()) { actions.showToast(COPY.busy, 'refused'); return; }
  // A stroke still being written belongs to what goes over.
  flushPendingRasterCommit();
  const { busy, transitioning } = useDocumentTabsStore.getState();
  if (busy || transitioning) { actions.showToast(COPY.wait, 'refused'); return; }
  useSizeNews.setState({ updating: true });
  const steps: Step[] = [], refused: string[] = [], toPage = new Map<string, OpenSize>();
  const release = await acquireDocumentResourceVisit(renderer);
  try {
    const open = openSizes().find(({ isOpen }) => isOpen);
    if (open) { await awaitPendingFullResolutionUpgrade(open.document.id); await readPrints(renderer, documentIn(open.tabId)!.layers); }
    const found = sizesBehind(renderer);
    if (!found) { actions.showToast(COPY.nothing, 'success'); return; }
    const giver = found.giver, document = documentIn(giver.tabId)!;
    if (!giver.isOpen) toPage.set(giver.tabId, giver);
    await awaitPendingFullResolutionUpgrade(document.id);
    await load(renderer, document.layers);
    await readPrints(renderer, document.layers);
    const stillSo = () => documentIn(giver.tabId) === document;
    let picture: PictureInHand | null = null;
    const look = async () => {
      picture ??= await lookAtPicture(renderer, document, new AbortController().signal);
      if (!picture) throw new Error('The picture could not be read.');
      return picture;
    };
    for (const size of openSizes().filter(({ tabId }) => tabId !== giver.tabId)) {
      if (!size.isOpen) toPage.set(size.tabId, size);
      const result = await bring(renderer, sizeInHand(renderer, document), stillSo, look, size, COPY.step(giver.title)).catch(() => COPY.failed);
      if (typeof result === 'string') refused.push(`${size.title}: ${result}`);
      else if (result) steps.push(result);
    }
    if (steps.length > 0 && stillSo()) useEditorStore.getState().linkSizes(giver.tabId, linkHavingGiven(sizeInHand(renderer, document)));
  } catch {
    refused.push(COPY.failed);
  } finally {
    // One that cannot be written stays loaded and is tried again at the next visit.
    for (const { tabId } of toPage.values()) { const now = documentIn(tabId); if (now) await pageInactiveDocument(renderer, now).catch(() => undefined); }
    release();
    useSizeNews.setState({ behind: new Map(), from: null, updating: false });
  }
  if (steps.length > 0) show(steps, COPY.updated(steps.map(({ title }) => title)), refused, actions);
  else if (refused.length > 0) actions.showToast(refused.join('. '), 'refused');
  void actions.refreshTabPictures?.(steps.map(({ tabId }) => tabId));
}
