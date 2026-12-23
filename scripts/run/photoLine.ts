/** The two things a person needs after the reason: where it is on the photo, and what to do next. */
import { nextStep, type RunBox, type RunPhoto, type RunSize } from '@/lib/run/contract';

const third = (at: number, whole: number) => Math.min(2, Math.max(0, Math.floor((at / whole) * 3)));

/** Such as "top right". The middle third counts as neither side. */
function partOfPhoto(box: RunBox, size: RunSize): string {
  const across = ['left', '', 'right'][third(box.x + box.width / 2, size.width)]!, down = ['top', '', 'bottom'][third(box.y + box.height / 2, size.height)]!;
  return [down, across].filter(Boolean).join(' ') || 'middle';
}

const whole = (value: number) => Math.round(value);
const boxText = (box: RunBox, size: RunSize | undefined) =>
  `${size ? partOfPhoto(box, size) + ', ' : ''}${whole(box.width)} x ${whole(box.height)} at ${whole(box.x)}, ${whole(box.y)}`;

/** Only these numbers mean something without the tool beside them. */
const TIMES_LARGER: ReadonlySet<string> = new Set(['photo-too-small', 'enlarged']);

export function placeAndNext(photo: RunPhoto): string[] {
  const at = photo.at?.filter(({ code }) => code === photo.code) ?? [];
  const boxes = at.flatMap(({ box }) => box ? [boxText(box, photo.size)] : []);
  const enlarged = at.find(({ code, value }) => TIMES_LARGER.has(code) && value !== undefined);
  const next = nextStep(photo);
  return [
    ...(boxes.length ? [`      where: ${boxes.join('; ')}${photo.size ? ` (of ${photo.size.width} x ${photo.size.height})` : ''}`] : []),
    ...(enlarged ? [`      it would have to be made ${enlarged.value} times larger${enlarged.limit === undefined ? '' : `; the limit is ${enlarged.limit}`}`] : []),
    ...(next ? [`      next: ${next.sentence}`] : []),
  ];
}
