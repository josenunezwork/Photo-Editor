import { hexToRgba, rgbaToLinearTuple } from '@/lib/color/color';
import { publishPointMove } from '@/lib/document/canvasPointMoves';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { planShopReady, type ShopReadyFacts, type ShopReadyPlan, type ShopReadySwitches } from '@/lib/layer/shopReadyPlan';
import { markInspectorEffectCommand } from '@/lib/shell/lastAppliedEffect';
import { shopReadyPort, type ShopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import type { Command } from '@/state/history';
import { hasPendingRasterCommit, useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { createSourceLayerPixels } from '@/state/sourceLayerPixels';
import type { CutoutDoubt, CutoutMend } from '@/tools/paint/cutoutMend';

import { cutCanvasMask, readCanvasMask, restoreCanvasMask, type MaskBefore, type MaskBridge } from './canvasMasks';
import { judgeShopReady, shopReadyPhoto } from './measureShopReady';
import { lookAgain, type CutoutConcern, type FoundCutout } from './secondLook';
import { SHOP_READY_COPY as COPY } from './shopReadyCopy';

/** What made the photo as it is now, for as long as that is the newest step. */
export interface ShopReadySession {
  readonly documentId: string;
  /** Our step, or null while every switch is off. */
  readonly command: Command | null;
  /** The newest step before ours. */
  readonly under: Command | null;
  readonly facts: ShopReadyFacts;
  readonly switches: ShopReadySwitches;
  readonly shadowFits: boolean;
  readonly found: Selection | null;
  readonly doubt: CutoutDoubt | null;
  /** What is not sure about a cut-out that was found without a doubt. */
  readonly concern: CutoutConcern | null;
  readonly mend: CutoutMend | null;
}

export type ShopReadyView = { readonly at: 'finding' | 'making' } | { readonly at: 'done'; readonly session: ShopReadySession };

const topStep = (): Command | null => useEditorStore.getState().history.undoStack.at(-1) ?? null;

/** Whether the photo still shows exactly what this session made. */
export function sessionStands(session: ShopReadySession): boolean {
  return useEditorStore.getState().document?.id === session.documentId && topStep() === (session.command ?? session.under);
}

/** The one photo this works on, or why there is none. */
function photoOf(document: Document): Layer | string {
  const photo = shopReadyPhoto(document);
  return photo === 'layers' ? COPY.onePhoto : photo === 'masked' ? COPY.masked
    : photo === 'locked' ? COPY.locked(document.layers.find((layer) => layer.visible)?.name ?? '') : photo;
}

type InstallBridge = MaskBridge & Pick<LayerResourceBridge, 'createLayer' | 'deleteMask' | 'disposeLayer' | 'installLayerPixelsChecked'
  | 'replaceLayerPixelsChecked'>;

/** Puts the pixels a plan needs beside the photo's own, and gives the masks it cut as they were. All of it, or none and the error. */
export function installShopReady(plan: ShopReadyPlan, coverage: Selection | null, photo: Layer | undefined, bridge: InstallBridge): MaskBefore[] {
  const made: (() => void)[] = [];
  try {
    const masks = plan.maskCuts.map((cut) => {
      const mask = readCanvasMask(cut.before, bridge);
      made.push(() => restoreCanvasMask(mask, bridge));
      cutCanvasMask(mask, cut, bridge);
      return mask;
    });
    if (plan.backdrop) {
      made.push(() => bridge.disposeLayer(plan.backdrop!.id));
      bridge.createLayer(plan.backdrop, rgbaToLinearTuple(hexToRgba('#ffffff')));
    }
    if (plan.shadow) {
      made.push(() => bridge.disposeLayer(plan.shadow!.id));
      bridge.createLayer(plan.shadow);
      createSourceLayerPixels(() => bridge as LayerResourceBridge).renderVectorLayerPixels(plan.shadow);
    }
    if (plan.masked && coverage && photo) {
      made.push(() => bridge.deleteMask(photo.id));
      bridge.createMask(photo, 1);
      (bridge.uploadMaskTopDown ?? bridge.uploadMask)(photo.id, coverage.width, coverage.height, coverage.data);
    }
    return masks;
  } catch (error) {
    for (const undo of made) { try { undo(); } catch { /* The first failure is the one to say. */ } }
    throw error;
  }
}

function install(plan: ShopReadyPlan, coverage: Selection | null, layerId: string): MaskBefore[] {
  const { document, resourceBridge: bridge } = useEditorStore.getState();
  if (!bridge) throw new Error('The photo is not ready to be changed.');
  return installShopReady(plan, coverage, document?.layers.find((layer) => layer.id === layerId), bridge);
}

function remove(plan: ShopReadyPlan, layerId: string, masks: readonly MaskBefore[]): void {
  const { resourceBridge: bridge } = useEditorStore.getState();
  if (!bridge) throw new Error('The photo is not ready to be changed.');
  for (const mask of masks) restoreCanvasMask(mask, bridge);
  if (plan.masked) bridge.deleteMask(layerId);
  if (plan.backdrop) bridge.disposeLayer(plan.backdrop.id);
  if (plan.shadow) bridge.disposeLayer(plan.shadow.id);
}

const limitsOf = (bridge: LayerResourceBridge) => ({
  maxTextureSize: bridge.maxTextureSize ?? 8192,
  reach: (effects: Layer['effects'], document: Document) => bridge.effectReach?.(effects, document) ?? 0,
});

/** Makes the photo from the facts as one step, on the photo as it was. Null when it could not; the photo is then as it was. */
function commit(facts: ShopReadyFacts, switches: ShopReadySwitches): { command: Command | null; shadowFits: boolean } | null {
  try { return commitPlan(facts, switches); } catch { return null; }
}

function commitPlan(facts: ShopReadyFacts, switches: ShopReadySwitches): { command: Command | null; shadowFits: boolean } | null {
  const { commitCompletedDocumentResourceCommand, document: before, history, resourceBridge: bridge } = useEditorStore.getState();
  if (!before || !bridge) return null;
  const plan = planShopReady(before, facts, switches, limitsOf(bridge));
  const shadowFits = !switches.background || !switches.shadow || plan?.shadow != null;
  if (!plan) return { command: null, shadowFits };
  if (!admitDocumentByteGrowth({ beforeDocument: before, afterDocument: plan.after, historyBytes: history.estimatedMemoryBytes, history }).admitted) return null;
  const coverage = facts.cutout?.coverage ?? null;
  const masks = install(plan, coverage, facts.layerId);
  const keptBytes = masks.reduce((bytes, mask) => bytes + mask.bytes.byteLength, plan.masked ? coverage?.data.byteLength ?? 0 : 0);
  const publish = () => commitCompletedDocumentResourceCommand(COPY.history, before, plan.after,
    () => { install(plan, coverage, facts.layerId); }, () => remove(plan, facts.layerId, masks), [],
    keptBytes, { fitViewportOnSizeChange: true, selectedLayerIdsAfter: [facts.layerId] });
  const witness = plan.move ? publishPointMove(plan.move, publish) : publish();
  if (!witness) {
    remove(plan, facts.layerId, masks);
    return null;
  }
  shopReadyPort()?.markDirty();
  const command = topStep();
  // Its strength is not one number, and the card has the switches: no Less and More for it.
  if (command) markInspectorEffectCommand(command);
  return { command, shadowFits };
}

/** Takes our own step back, so that the next one is made on the photo as it was. False, with the photo untouched, in the middle of another edit. */
function takeBack(session: ShopReadySession): boolean {
  const { effectDraft, opacityDraft, undo } = useEditorStore.getState();
  if (!sessionStands(session)) return false;
  if (effectDraft || opacityDraft || hasPendingRasterCommit() || shopReadyPort()?.editIsActive()) {
    shopReadyPort()?.notify(COPY.busy, 'refused');
    return false;
  }
  if (!session.command) return true;
  undo();
  return topStep() === session.under;
}

function sessionFrom(document: Document, layer: Layer, cutout: FoundCutout, own: boolean,
  mend: CutoutMend | null, port: ShopReadyPort, before?: ShopReadySession): ShopReadySession | null {
  const renderer = port.renderer();
  const judged = renderer && judgeShopReady(document, layer, cutout, own, renderer);
  if (!judged) return null;
  const { concern, doubt, facts, found, sure } = judged;
  // What a person switched off stays off. Off because the first cut-out was doubtful is not their word.
  const was = before?.switches, theirs = before && before.facts.cutout && !before.doubt && !before.concern ? was : undefined;
  const switches = {
    straighten: facts.turn !== 0 && (!before || before.facts.turn === 0 || before.switches.straighten),
    background: sure && (theirs?.background ?? true), shadow: was?.shadow ?? true, light: was?.light ?? true, square: sure && (theirs?.square ?? true),
  };
  const under = topStep();
  const made = commit(facts, switches);
  return made && { documentId: document.id, under, facts, found, doubt, concern, mend, ...made, switches };
}

/** The whole of it for the photo on screen. Null when there was nothing to do or the person stopped it; the reason has been said. */
export async function makeShopReady(show: (view: ShopReadyView | null) => void): Promise<ShopReadySession | null> {
  const port = shopReadyPort();
  const opened = useEditorStore.getState().document;
  if (!port || !opened) return null;
  if (port.editIsActive() || hasPendingRasterCommit()) { port.notify(COPY.busy, 'refused'); return null; }
  const refusal = photoOf(opened);
  if (typeof refusal === 'string') { port.notify(refusal, 'refused'); return null; }
  show({ at: 'finding' });
  try {
    await awaitPendingFullResolutionUpgrade(opened.id);
    const start = useEditorStore.getState().document;
    if (start?.id !== opened.id) return null;
    const own = start.selection?.bounds ? start.selection : null;
    const cutout = own ? { source: start, selection: own, doubt: null } : await port.find();
    const document = useEditorStore.getState().document, layer = document && photoOf(document);
    if (!cutout || !document || document !== cutout.source || !layer || typeof layer === 'string') return null;
    show({ at: 'making' });
    // Lets the card say so before the photo changes.
    await new Promise((resolve) => { requestAnimationFrame(() => { setTimeout(resolve); }); });
    if (useEditorStore.getState().document !== document) return null;
    const renderer = port.renderer();
    const abort = new AbortController();
    const stopOnSwitch = useEditorStore.subscribe((state) => { if (state.document !== document) abort.abort(); });
    const seen = own || !renderer ? cutout : await lookAgain(document, cutout, renderer, abort.signal).finally(stopOnSwitch);
    if (useEditorStore.getState().document !== document) return null;
    const session = sessionFrom(document, layer, seen, own !== null, null, port);
    if (!session) port.notify(COPY.failed, 'error');
    return session;
  } catch {
    port.notify(COPY.failed, 'error');
    return null;
  }
}

/** The same photo with other switches, still one step. Null when the photo is no longer ours to change. */
export function switchShopReady(session: ShopReadySession, switches: ShopReadySwitches): ShopReadySession | null {
  if (!takeBack(session)) return sessionStands(session) ? session : null;
  const made = commit(session.facts, switches);
  if (made) return { ...session, ...made, switches };
  shopReadyPort()?.notify(COPY.failed, 'error');
  const again = commit(session.facts, session.switches);
  return again && { ...session, ...again };
}

/** Opens the found product for mending on the photo as it was; the result is made again from what is kept. */
export async function mendShopReady(session: ShopReadySession, publish: (session: ShopReadySession | null) => void): Promise<void> {
  const port = shopReadyPort();
  if (!port || !takeBack(session)) return;
  const document = useEditorStore.getState().document;
  if (!document) return;
  publish({ ...session, command: null });
  const again = () => { publish(switchShopReady({ ...session, command: null }, session.switches)); };
  await port.mend({
    found: session.found, doubt: session.doubt, mend: session.mend, history: COPY.history, action: COPY.useCutout,
    back: again,
    // The panel closes on the photo as it was; the photo changes right after.
    accept: (selection, mend) => queueMicrotask(() => {
      const live = useEditorStore.getState().document, layer = live && photoOf(live);
      publish(live && layer && typeof layer !== 'string' ? sessionFrom(live, layer, { selection, doubt: null }, true, mend, port, session) : null);
    }),
  });
}
