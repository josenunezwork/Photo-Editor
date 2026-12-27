/** Find Specks and Find Cables and Wires with their value: they find, and clean or remove all of it in one step. */
import { leastCableScore } from '@/lib/cables/cableCertainty';
import { sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { REPAIR_AMOUNT } from '@/lib/repairChoices';
import { leastSpeckScore } from '@/lib/specks/speckAmount';
import { layerSourceSize, type Layer } from '@/model/Layer';
import { FIND_CABLES_COPY } from '@/ui/canvas/find-cables-lazy/cablePaths';
import { healFoundCables, lookForCables } from '@/ui/canvas/find-cables-lazy/cableWork';
import { FIND_SPECKS_COPY } from '@/ui/canvas/find-specks-lazy/findSpecksCopy';
import { fillFoundSpecks, lookForSpecks } from '@/ui/canvas/find-specks-lazy/speckWork';
import { findPorts, getActiveFindOverlay, type FindPorts } from '@/ui/canvas/findSpecksState';
import { chooseFindOverlayTarget, commitFindOverlayPatches, type FindOverlayTarget } from '@/ui/canvas/pixelOps/findOverlayLayer';

import { boxesOf, boxRound, lookEverywhere, refused, type RepairAnswer } from './repairAnswer';

type Copy = typeof FIND_SPECKS_COPY | typeof FIND_CABLES_COPY;

/** The layer to look at, or why there is none and what to run first. */
function targetOf(ports: FindPorts, copy: Copy): FindOverlayTarget | string {
  if (getActiveFindOverlay() !== 'none') return copy.busy;
  const target = chooseFindOverlayTarget(ports.editIsActive, copy);
  return target === copy.hidden ? `${copy.hidden} editor.layer.toggle-layer shows it.` : target;
}

const layerScale = (layer: Layer): number => Math.max(layer.size.w / layerSourceSize(layer).w, layer.size.h / layerSourceSize(layer).h);
const noneAt = (copy: Copy, isSelected: boolean, found: number, amount: number): RepairAnswer => ({
  kind: 'nothing', found: 0,
  reason: found > 0 && amount < REPAIR_AMOUNT.max
    ? `Nothing plain enough at amount ${String(amount)}. A higher amount takes ${String(found)} fainter ones as well.`
    : `${copy === FIND_CABLES_COPY && !isSelected ? 'No cables found' : copy.none(isSelected)}.${lookEverywhere(isSelected)}`,
});

/** Puts one step into History, or says why there is none. */
function keep(ports: FindPorts, target: FindOverlayTarget, copy: Copy, failed: string, options: { readonly patches: Parameters<typeof commitFindOverlayPatches>[0]; readonly tileSize: number; readonly said: string }): string | null {
  const compositor = ports.compositorRef.current, nothing = () => undefined;
  if (!compositor) return copy.unreadable;
  try {
    return commitFindOverlayPatches(options.patches, {
      ...ports, target, compositor, tileSize: options.tileSize, historyLabel: copy.history, changedCopy: copy.changed, doneCopy: options.said, onDone: nothing, onAbortClose: nothing,
    }) ? null : copy.changed;
  } catch {
    ports.dirtyRef.current = true;
    return failed;
  }
}

export async function cleanSpecks(amount: number, signal: AbortSignal): Promise<RepairAnswer> {
  const copy = FIND_SPECKS_COPY, ports = findPorts(), compositor = ports?.compositorRef.current, target = ports && targetOf(ports, copy);
  if (!compositor || !target) return refused(copy.unreadable);
  if (typeof target === 'string') return refused(target);
  const look = await lookForSpecks(compositor, target, signal);
  if (look === null || typeof look === 'string') return refused(look ?? copy.failed);
  const { document, layer } = target, isSelected = Boolean(document.selection?.bounds), least = leastSpeckScore(amount), plain = look.finds.filter(({ score }) => score >= least);
  const texture = look.busyAreas.length ? { note: copy.busyAreas(look.busyAreas.length) } : {};
  if (!plain.length) return { ...noneAt(copy, isSelected, look.finds.length, amount), details: texture } as RepairAnswer;
  const filled = await fillFoundSpecks(compositor, layer, plain, look.finds, signal);
  if (filled === null || typeof filled === 'string') return refused(filled ?? copy.notCleaned);
  const patches = filled.patches.map(({ plan, before, after }) => ({ rect: plan.rect, mask: plan.mask, before, after }));
  const reason = keep(ports, target, copy, copy.notCleaned, { patches, tileSize: 64, said: copy.done(filled.cleaned.length) });
  if (reason) return refused(reason);
  const plainest = [...filled.cleaned].sort((a, b) => b.score - a.score);
  return {
    kind: 'done', found: plain.length,
    details: {
      cleaned: filled.cleaned.length, ...texture,
      ...boxesOf(plainest.map(({ left, top, width, height }) => boxRound(
        [[left, top], [left + width, top], [left + width, top + height], [left, top + height]].map(([x, y]) => sourceToDocumentPoint(layer, { x: x!, y: y! })), document))),
    },
  };
}

export async function removeCables(amount: number, signal: AbortSignal): Promise<RepairAnswer> {
  const copy = FIND_CABLES_COPY, ports = findPorts(), compositor = ports?.compositorRef.current, target = ports && targetOf(ports, copy);
  if (!compositor || !target) return refused(copy.unreadable);
  if (typeof target === 'string') return refused(target);
  const finds = await lookForCables(compositor, target, signal);
  if (finds === null || typeof finds === 'string') return refused(finds ?? copy.failed);
  const { document, layer } = target, isSelected = Boolean(document.selection?.bounds), least = leastCableScore(amount), plain = finds.filter(({ score }) => score >= least);
  if (!plain.length) return noneAt(copy, isSelected, finds.length, amount);
  const healed = await healFoundCables(compositor, target, plain, signal);
  if (healed === null || typeof healed === 'string') return refused(healed ?? copy.notRemoved);
  const reason = keep(ports, target, copy, copy.notRemoved, { patches: healed.patches, tileSize: 128, said: copy.done(Math.max(1, healed.removed.length)) });
  if (reason) return refused(reason);
  return {
    kind: 'done', found: plain.length,
    details: {
      removed: healed.removed.length,
      ...boxesOf(healed.removed.map(({ points, width }) => boxRound(points.map((at) => sourceToDocumentPoint(layer, at)), document, (width / 2) * layerScale(layer)))),
    },
  };
}
