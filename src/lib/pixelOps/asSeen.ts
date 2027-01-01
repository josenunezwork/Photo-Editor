/** A layer that was cut out keeps colors under its clear pixels, and nobody sees them: whatever measures a picture looks at it as if it lay on gray. */
export function asSeen<T extends { readonly data: Uint8ClampedArray }>(picture: T): T {
  let isClear = false;
  for (let at = 3; at < picture.data.length && !isClear; at += 4) isClear = picture.data[at]! < 255;
  if (!isClear) return picture;
  const data = new Uint8ClampedArray(picture.data);
  for (let at = 0; at < data.length; at += 4) { const a = data[at + 3]! / 255; for (let c = 0; c < 3; c += 1) data[at + c] = 128 + (data[at + c]! - 128) * a; data[at + 3] = 255; }
  return { ...picture, data };
}
