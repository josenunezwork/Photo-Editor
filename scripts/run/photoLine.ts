import { nextStep, type RunBox, type RunPhoto, type RunSize } from '@/lib/run/contract';

const third = (at: number, whole: number) => Math.min(2, Math.max(0, Math.floor((at / whole) * 3)));

function partOfPhoto(box: RunBox, size: RunSize): string {
  const across = ['left', '', 'right'][third(box.x + box.width / 2, size.width)]!, down = ['top', '', 'bottom'][third(box.y + box.height / 2, size.height)]!;
  return [down, across].filter(Boolean).join(' ') || 'middle';
}

const whole = (value: number) => Math.round(value);
const boxText = (box: RunBox, size: RunSize | undefined) =>
  `${size ? partOfPhoto(box, size) + ', ' : ''}${whole(box.width)} x ${whole(box.height)} at ${whole(box.x)}, ${whole(box.y)}`;

const TIMES_LARGER: ReadonlySet<string> = new Set(['photo-too-small', 'enlarged']);

export function placeAndNext(photo: RunPhoto): string[] {
  const at = photo.at?.filter(({ code }) => code === photo.code) ?? [];
  const boxes = at.flatMap(({ box }) => box ? [boxText(box, photo.size)] : []);
  const enlarged = at.find(({ code, value }) => TIMES_LARGER.has(code) && value !== undefined);
  const smaller = at.find(({ code, value }) => code === 'stands-smaller' && value !== undefined);
  const next = nextStep(photo);
  return [
    ...(boxes.length ? [`      where: ${boxes.join('; ')}${photo.size ? ` (of ${photo.size.width} x ${photo.size.height})` : ''}`] : []),
    ...(enlarged ? [`      it would have to be made ${enlarged.value} times larger${enlarged.limit === undefined ? '' : `; the limit is ${enlarged.limit}`}`] : []),
    ...(smaller ? [`      the product fills ${whole(smaller.value! * 100)}% of the frame`] : []),
    ...(next ? [`      next: ${next.sentence}`] : []),
  ];
}
