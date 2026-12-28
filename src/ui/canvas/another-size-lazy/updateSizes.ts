import type { Compositor } from '@/engine/Compositor';
import { openDocumentTabs } from '@/lib/document/documentTabLabels';
import { planAnotherSize } from '@/lib/document/sameInAnotherSize';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { linkHavingGiven, linkWithNews, newsFor, printMask, type PixelPrints, type SizeNews } from '@/lib/document/sizeNews';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { operationNotificationPolicy, shownEverywhere } from '@/lib/platform/notifications';
import { useSizeNews, useSizeQuestions, type SizeAnswers, type SizeQuestion } from '@/lib/shell/anotherSizeState';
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

import { lookAtPicture, movedMask, placementForExistingSize, type PictureInHand } from './anotherSize';
import { SIZE_NEWS_COPY as COPY } from './copy';
import { printsOf, readPrints, rememberPrints, sizeInHand } from './pixelPrints';
import { giftsFor, givesToAll, questionsFor, questionsToShow, type Gift, type SizeTaking } from './sizeQuestions';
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
export function openSizes(family = useEditorStore.getState().document?.sizeLink?.family): OpenSize[] {
  const { activeTabId, tabs } = useDocumentTabsStore.getState(), shown = useEditorStore.getState().document;
  if (!family) return [];
  const sizes = openDocumentTabs(tabs, activeTabId, shown).filter(({ document }) => document.sizeLink?.family === family);
  // Beside its poster, "Mill Poster Square" is the Square.
  return sizes.map((size) => { const whole = sizes.find(({ title }) => size.title.startsWith(title + ' ')); return whole ? { ...size, title: size.title.slice(whole.title.length + 1) } : size; });
}

/** The sizes a change has not reached, and the one that has it: the picture on screen, or else one that has something for it. */
export function sizesBehind(renderer: Compositor): SizesBehind | null {
  const sizes = openSizes(), open = sizes.find(({ isOpen }) => isOpen);
  if (!open || sizes.length < 2) return null;
  const has = (giver: OpenSize, size: OpenSize) => newsFor(sizeInHand(renderer, giver.document), sizeInHand(renderer, size.document)).length > 0;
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

function commit(renderer: Compositor, { tabId }: SizeTaking, isOpen: boolean, before: Document, after: Document, made: readonly string[], label: string): Command | null {
  const held = holds(before, after, made), store = useEditorStore.getState();
  if (!isOpen) {
    const ids = renderer.resources.documentResourceIds(before.id) ?? before.layers.map(({ id }) => id);
    renderer.resources.rememberDocumentResourceIds(before.id, [...new Set([...ids, ...made])]);
    const kept: StepHolds = { dispose: held.dispose, memoryBytes: held.memoryBytes, bottomEvictionResources: { ids: ['', ...held.old], disposeId: held.free } };
    return store.commitToParkedTab(tabId, label, (now) => (now === before ? after : now), kept);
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

/** The layers of a size whose pixels decide what it takes: a picture painted on here must not be taken for an untouched one. */
const pixelsOf = (news: readonly SizeNews[]) => [...new Set(news.flatMap((item) => {
  if (item.kind === 'gone') return [item.to];
  return 'part' in item && (item.part === 'picture' || item.part === 'mask' || item.to.hasMask) ? [item.to] : [];
}))];

type Layout = (from: SizeTaking, size: Document) => Promise<LaidOut>;

/** Brings one size what it is to get, as one step of its own History. Null when it had it all along, a sentence when it cannot take it. */
async function bring(renderer: Compositor, size: SizeTaking, isOpen: boolean, gifts: readonly Gift[], isGiver: boolean, stillSo: () => boolean, layOut: Layout): Promise<Step | Refusal | null> {
  const { hand: mine, tabId, title } = size, before = mine.document;
  const plans = new Map<Gift, LaidOut | null>();
  for (const gift of gifts) plans.set(gift, needsLayingOut(gift.for(mine).news) ? await layOut(gift.from, before) : null);
  // One that only writes down what it gave says nothing when it was changed meanwhile.
  if (!stillSo() || documentIn(tabId) !== before) return gifts.length > 0 ? COPY.changed : null;
  // Nothing below waits: what is read here is what the step is made from.
  const { history } = isOpen ? useEditorStore.getState() : useDocumentTabsStore.getState().tabs.find(({ id }) => id === tabId)!.session!;
  const made: string[] = [];
  let now = mine, command: Command | null = null, label = '';
  try {
    for (const gift of gifts) {
      const { kept, news } = gift.for(now), { hand: giver } = gift.from;
      if (news.length + kept.length === 0) continue;
      const { document, toDraw } = sizeWithNews(giver, now, news, plans.get(gift)!, renderer.caps.maxTextureSize);
      const admission = admitDocumentByteGrowth({ beforeDocument: before, afterDocument: document, historyBytes: history.estimatedMemoryBytes, history });
      if (!admission.admitted) return admission.refusal.message;
      const prints = draw(renderer, toDraw, document, giver.document, now.document, made);
      const pixels = (layer: Layer) => prints.get(layer.id) ?? printsOf(renderer, layer);
      const link = linkWithNews(giver, now, { document, link: document.sizeLink!, pixels }, news, kept, gift.isUpdate);
      if (news.length > 0) label ||= COPY.step(gift.from.title);
      now = { document: news.length > 0 ? document : now.document, link, pixels };
    }
    const link = isGiver ? linkHavingGiven(now) : now.link, store = useEditorStore.getState();
    if (now.document === before) { if (link !== before.sizeLink) store.linkSizes(tabId, link); return null; }
    const after = { ...now.document, sizeLink: link }, stays = new Set(after.layers.map(({ id }) => id));
    command = commit(renderer, size, isOpen, before, after, made.filter((id) => stays.has(id)), label);
    // What a second gift drew over was never seen.
    if (command) for (const id of made) if (!stays.has(id)) renderer.disposeLayerResource(id);
  } finally {
    if (!command) for (const id of made) renderer.disposeLayerResource(id);
  }
  return command ? { tabId, title, command, documentId: before.id } : COPY.changed;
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

/**
 * One press: what one size has goes to every other open one that lacks it. A size that cannot take it is named, and the
 * others go on. Returns what the person has to decide first, and has then changed nothing.
 */
async function update(renderer: Compositor, actions: NoticeActions, answers: SizeAnswers | null): Promise<readonly SizeQuestion[]> {
  useSizeNews.setState({ updating: true });
  const steps: Step[] = [], refused: string[] = [], toPage = new Set<string>(), signal = new AbortController().signal;
  let asked: readonly SizeQuestion[] = [];
  const release = await acquireDocumentResourceVisit(renderer);
  try {
    const open = openSizes().find(({ isOpen }) => isOpen);
    if (open) { await awaitPendingFullResolutionUpgrade(open.document.id); await readPrints(renderer, documentIn(open.tabId)!.layers); }
    const found = sizesBehind(renderer);
    if (!found) { actions.showToast(COPY.nothing, 'success'); return []; }
    const isOpen = (tabId: string) => tabId === useDocumentTabsStore.getState().activeTabId;
    const taking = async ({ tabId, title }: OpenSize): Promise<SizeTaking> => {
      await awaitPendingFullResolutionUpgrade(documentIn(tabId)!.id);
      return { tabId, title, hand: sizeInHand(renderer, documentIn(tabId)!) };
    };
    const ready = async ({ hand, tabId }: SizeTaking, layers = hand.document.layers) => { if (!isOpen(tabId)) toPage.add(tabId); await load(renderer, layers); await readPrints(renderer, layers); };
    const giver = await taking(found.giver), all = [giver];
    await ready(giver);
    for (const size of openSizes().filter(({ tabId }) => tabId !== giver.tabId)) {
      const mine = await taking(size);
      await ready(mine, pixelsOf(newsFor(giver.hand, mine.hand)));
      all.push(mine);
    }
    const questions = questionsFor(giver, all.slice(1));
    if (questions.length > 0 && !answers) { asked = await questionsToShow(renderer, questions, ready, signal); return asked; }
    const chosen: SizeAnswers = answers ?? new Map();
    for (const [at, size] of all.entries()) {
      if (size === giver || ![...chosen.values()].includes(size.tabId)) continue;
      await ready(size);
      all[at] = { ...size, hand: { ...size.hand, link: linkHavingGiven(size.hand, givesToAll(size.tabId, questions, chosen)) } };
    }
    const stillSo = () => documentIn(giver.tabId) === giver.hand.document;
    const looks = new Map<SizeTaking, PictureInHand>();
    const layOut: Layout = async (from, size) => {
      const picture = looks.get(from) ?? await lookAtPicture(renderer, from.hand.document, signal);
      if (!picture) throw new Error('The picture could not be read.');
      looks.set(from, picture);
      const { boxOf, look: ground, photoGround, startFit } = picture, { fit } = size.sizeLink!;
      const resolvedFit = !photoGround ? 'stretch' : fit === 'stretch' ? startFit : fit;
      const { keep, subjectX } = placementForExistingSize(picture, from.hand.link, size, resolvedFit);
      return { boxOf, plan: planAnotherSize(from.hand.document, size, resolvedFit, boxOf, ground, keep, subjectX), calm: ground?.calm ?? null };
    };
    // The giver takes its own last, where another size's version was chosen for all: until then it is what the others are given.
    for (const size of [...all.slice(1), giver]) {
      if (size === giver && steps.length === 0 && refused.length > 0) break;
      const result = await bring(renderer, size, isOpen(size.tabId), giftsFor(size, giver, all, questions, chosen), size === giver, stillSo, layOut).catch(() => COPY.failed);
      if (typeof result === 'string') refused.push(`${size.title}: ${result}`);
      else if (result) steps.push(result);
    }
  } catch {
    refused.push(COPY.failed);
  } finally {
    // One that cannot be written stays loaded and is tried again at the next visit.
    for (const tabId of toPage) { const now = documentIn(tabId); if (now) await pageInactiveDocument(renderer, now).catch(() => undefined); }
    release();
    useSizeNews.setState(asked.length > 0 ? { updating: false } : { behind: new Map(), from: null, updating: false });
  }
  if (steps.length > 0) show(steps, COPY.updated(steps.map(({ title }) => title)), refused, actions);
  else if (refused.length > 0) actions.showToast(refused.join('. '), 'refused');
  void actions.refreshTabPictures?.(steps.map(({ tabId }) => tabId));
  return [];
}

/** Null when the person changed their mind. */
const askWhich = (asked: readonly SizeQuestion[]): Promise<SizeAnswers | null> => new Promise((resolve) => {
  useSizeQuestions.setState({ asked, answer: (answers) => { useSizeQuestions.setState({ answer: null }); resolve(answers); } });
});

export async function updateSizes(actions: NoticeActions): Promise<void> {
  const port = shopReadyPort(), renderer = port?.renderer();
  if (!renderer || useSizeNews.getState().updating || useSizeQuestions.getState().answer) return;
  if (port!.editIsActive()) { actions.showToast(COPY.busy, 'refused'); return; }
  // A stroke still being written belongs to what goes over.
  flushPendingRasterCommit();
  const { busy, transitioning } = useDocumentTabsStore.getState();
  if (busy || transitioning) { actions.showToast(COPY.wait, 'refused'); return; }
  const asked = await update(renderer, actions, null);
  // Nothing is held while the person thinks it over: the pictures are read again afterwards.
  const answers = asked.length > 0 ? await askWhich(asked) : null;
  if (answers) await update(renderer, actions, answers);
}
