const WIDTH = 400;
const HEIGHT = 320;

export function catalogueSubjectMask(contains: (x: number, y: number) => boolean): Uint8Array {
  const alpha = new Uint8Array(WIDTH * HEIGHT);
  for (let i = 0; i < alpha.length; i++) if (contains(i % WIDTH, Math.floor(i / WIDTH))) alpha[i] = 255;
  return alpha;
}

const shoe = (cx: number) => catalogueSubjectMask((x, y) => ((x - cx) / 45) ** 2 + ((y - 160) / 55) ** 2 <= 1);
export const matchingShoes = [shoe(122), shoe(278)];
export const shelfProducts = [shoe(90), shoe(200), shoe(310)];
export const insetBottle = catalogueSubjectMask((x, y) => x >= 153 && x < 247 && y >= 5 && y < 280);

export function catalogueSubjectPhoto(parts: readonly Uint8Array[]) {
  const rgba = new Uint8Array(WIDTH * HEIGHT * 4);
  for (let i = 0; i < WIDTH * HEIGHT; i++) {
    const value = parts.some(part => part[i]) ? 145 : 18 + Math.round(30 * (i % WIDTH) / WIDTH);
    rgba.set([value, value, value, 255], i * 4);
  }
  return { width: WIDTH, height: HEIGHT, rgba };
}
