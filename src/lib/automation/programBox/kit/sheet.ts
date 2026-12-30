/** Pictures made small and laid side by side. In a file of its own: the app needs this much of the kit, and not the rest of a look. */
import { blankPicture, fill, resize, type Picture } from './pictures';

const OF_MANY = 224, ACROSS = 4;

export const smaller = (picture: Picture, edge: number): Picture => resize(picture, { width: Math.min(edge, picture.width), height: Math.min(edge, picture.height) });

/** `ground` where a picture is clear. */
export function over(picture: Picture, ground: (x: number, y: number) => number): Picture {
  const out = blankPicture(picture.width, picture.height);
  for (let at = 0; at < out.data.length; at += 4) {
    const light = ground(at / 4 % picture.width, Math.floor(at / 4 / picture.width)), a = picture.data[at + 3]! / 255;
    for (let channel = 0; channel < 3; channel += 1) out.data[at + channel] = picture.data[at + channel]! * a + light * (1 - a);
    out.data[at + 3] = 255;
  }
  return out;
}

/** White, but gray under what would vanish on it, like a white logo without a ground. */
function groundUnder({ data }: Picture): number {
  let clear = 0, solid = 0, light = 0;
  for (let at = 0; at < data.length; at += 4) if (data[at + 3]! < 8) clear += 1; else if (data[at + 3]! > 128) { solid += 1; if (Math.min(data[at]!, data[at + 1]!, data[at + 2]!) > 215) light += 1; }
  return clear > data.length / 80 && solid > 0 && light > solid * 0.8 ? 110 : 255;
}

/** A picture on the ground that suits it, which is reckoned once and not for each of its pixels. */
export function onGround(picture: Picture): Picture {
  const ground = groundUnder(picture);
  return over(picture, () => ground);
}

/** On white, `most` side by side. */
export function sheetOf(pictures: readonly Picture[], edge = OF_MANY, most = ACROSS): Picture {
  const across = Math.min(most, pictures.length), cell = edge + 8, sheet = fill(across * cell, Math.ceil(pictures.length / across) * cell, '#ffffff');
  pictures.forEach((picture, index) => {
    const { data, height, width } = onGround(picture), x = index % across * cell + 4, y = Math.floor(index / across) * cell + 4;
    for (let row = 0; row < height; row += 1) sheet.data.set(data.subarray(row * width * 4, (row + 1) * width * 4), ((y + row) * sheet.width + x) * 4);
  });
  return sheet;
}
