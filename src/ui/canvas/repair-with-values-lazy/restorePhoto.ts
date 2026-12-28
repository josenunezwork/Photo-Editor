/** Restore Old Photo with its values: every repair of the window, as strong as asked, in one step. */
import { applyHomography, homographyFromRect } from '@/lib/homography';
import { transferableRgbaBuffer } from '@/lib/pixelOps/rgbaImage';
import { RESTORE_FAULTS } from '@/lib/repairChoices';
import type { Rect } from '@/lib/restoreOldPhoto/patches';
import { hasRepairFor, isRepaired, RESTORE_NAMES, usualSettings, type OldPhoto, type RestoreFaultId, type RestoreSettings } from '@/lib/restoreOldPhoto/restoreTypes';
import type { Point } from '@/model/types';
import { keepRestoredPhoto } from '@/ui/canvas/restore-old-photo-lazy/keepRestoredPhoto';
import { cropMovesOnlyLayers, readWhole } from '@/ui/canvas/restore-old-photo-lazy/photoAsSeen';
import { readOpenPhoto } from '@/ui/canvas/restore-old-photo-lazy/readOpenPhoto';
import { RESTORE_OLD_PHOTO_COPY as COPY } from '@/ui/canvas/restore-old-photo-lazy/restoreOldPhotoCopy';
import { readOldPhotoInWorker } from '@/ui/canvas/restore-old-photo-lazy/restoreWorkerHost';

import { boxRound, boxesOf, rectPoints, refused, type RepairAnswer, type RepairBox } from './repairAnswer';

/** Where a fault lies on what is kept: the straightened page, or the photo it was found on. Without marks it is the whole page. */
function placesOf(old: OldPhoto, id: RestoreFaultId, isStraight: boolean): RepairBox[] {
  const { page, photo } = old, leaning = old.corners && !isStraight ? homographyFromRect(page.width, page.height, old.corners) : null;
  const size = isStraight ? page : photo, place = (points: readonly Point[], margin = 0) => boxRound(points.flatMap((at) => (leaning ? applyHomography(leaning, at) ?? [] : at)), size, margin);
  const marks = old.faults.find((fault) => fault.id === id)?.marks;
  if (id === 'stains') return old.stains.map((stain: Rect) => place(rectPoints(stain)));
  return [
    ...(marks?.spots ?? []).map(({ x, y, radius }) => place([{ x: x * page.width, y: y * page.height }], Math.max(1, radius * page.width))),
    ...(marks?.lines ?? []).map((line) => place(line.map(({ x, y }) => ({ x: x * page.width, y: y * page.height })), 2)),
    ...(marks?.areas ?? []).map((area) => place(area.map(({ x, y }) => ({ x: x * page.width, y: y * page.height })), 2)),
  ];
}

export async function restorePhoto(values: Readonly<Record<RestoreFaultId, number>>, takesUnsure: boolean, signal: AbortSignal): Promise<RepairAnswer> {
  const read = await readOpenPhoto(COPY, signal, async (compositor, photo) => {
    const pixels = await readWhole(compositor, photo, signal);
    const old = pixels && await readOldPhotoInWorker(
      { width: pixels.width, height: pixels.height, pixels: transferableRgbaBuffer(pixels.data), mayStraighten: cropMovesOnlyLayers(photo.document) }, signal, () => undefined);
    return old && { old, photo };
  }).catch(() => COPY.unread);
  if (typeof read === 'string') return refused(read);

  const { old, photo } = read, { faults } = old, usual = usualSettings(faults);
  const settings: RestoreSettings = {
    on: { ...usual.on, ...Object.fromEntries(faults.map(({ id, isSure }) => [id, isSure || takesUnsure])) },
    strength: Object.fromEntries(RESTORE_FAULTS.map((id) => [id, values[id] / 100])) as RestoreSettings['strength'],
  };
  const isStraight = old.corners !== null && isRepaired(settings, 'angle');
  const said = ({ id, count, isSure }: OldPhoto['faults'][number]) => ({ fault: id, name: RESTORE_NAMES[id], isSure, ...(count === undefined ? {} : { count }), ...boxesOf(placesOf(old, id, isStraight)) });
  const taken = faults.filter(({ id }) => isRepaired(settings, id) && hasRepairFor(old, id)), left = faults.filter((fault) => !taken.includes(fault));
  // Asked for, and not on this photo: said, so that nobody takes it for repaired.
  const notFound = RESTORE_FAULTS.filter((id) => values[id] > 0 && !faults.some((fault) => fault.id === id));
  const details = { repaired: taken.map(said), left: left.map(said), notFound, ...(old.hasManualFoldHint && isRepaired(settings, 'lines') ? { hasManualFoldHint: true } : {}) };
  if (!taken.length) {
    const names = left.map(({ id }) => RESTORE_NAMES[id]).join(', '), none = old.isDoubtful ? COPY.noneSure : COPY.noneNeeded;
    const reason = !left.length ? none
      : left.some(({ id, isSure }) => isSure && !hasRepairFor(old, id)) ? `Found, but there is not enough nearby photo to fill it: ${names}.`
        : left.some(({ isSure }) => isSure) ? `Found and left alone, because their values are 0 or false: ${names}.`
          : `${none} These may belong to it: ${names}. Run it again with unsure true to repair them too.`;
    return { kind: 'nothing', found: faults.length, reason, details };
  }
  // The window's switch for a print at an angle has no strength; keeping goes by the switch alone.
  const reason = await keepRestoredPhoto(photo, old, { ...settings, on: { ...settings.on, angle: isStraight } }, signal, () => undefined).catch(() => COPY.failed);
  return reason === null ? { kind: 'done', found: faults.length, details } : refused(reason);
}
