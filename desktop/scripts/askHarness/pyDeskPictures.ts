/** Pictures and masks as they come from the desk's Python and go back to it. */
import { Mask } from '@/lib/automation/programBox/kit/maskOf';
import type { Picture } from '@/lib/automation/programBox/kit/pictures';

import type { DeskPicture, NamedTool } from '../pydesk/deskToolsPort';

export type Size = Parameters<NamedTool>[1][number];

export const asPicture = ({ data, height, width }: DeskPicture): Picture => ({ width, height, left: 0, top: 0, data });
export const bytesOf = ({ data }: Pick<Picture, 'data'>): Uint8Array => new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
export const area = ({ height, width }: Size): number => width * height * 4;

/** A mask comes as a picture a quarter as wide: four of its pixels in each one of that. */
export const isMaskOf = (mask: Size | undefined, { height, width }: Size): boolean => mask?.width === Math.ceil(width / 4) && mask.height === height;
export function maskIn(photo: Picture, { data, width: quarter }: DeskPicture): Mask {
  const { height, width } = photo, cover = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) cover.set(data.subarray(y * quarter * 4, y * quarter * 4 + width), y * width);
  return new Mask(photo, cover);
}
