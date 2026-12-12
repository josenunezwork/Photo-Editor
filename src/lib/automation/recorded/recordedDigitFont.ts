/**
 * 5×7 bitmap digits for the numbered step markers on the one annotated image
 * (draft ADR rec-automate, decision 13). Each glyph is seven rows, top first;
 * bit 4 is the leftmost column. Drawn on a CPU RGBA buffer, never through a font
 * or canvas 2D.
 */

export const RECORDED_DIGIT_WIDTH = 5;
export const RECORDED_DIGIT_HEIGHT = 7;

export const RECORDED_DIGIT_GLYPHS: readonly (readonly number[])[] = Object.freeze([
  [0b01110, 0b10001, 0b10011, 0b10101, 0b11001, 0b10001, 0b01110], // 0
  [0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110], // 1
  [0b01110, 0b10001, 0b00001, 0b00010, 0b00100, 0b01000, 0b11111], // 2
  [0b11111, 0b00010, 0b00100, 0b00010, 0b00001, 0b10001, 0b01110], // 3
  [0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010], // 4
  [0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110], // 5
  [0b00110, 0b01000, 0b10000, 0b11110, 0b10001, 0b10001, 0b01110], // 6
  [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000], // 7
  [0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110], // 8
  [0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00010, 0b01100], // 9
].map((rows) => Object.freeze(rows)));

/** True when the glyph for `digit` has its pixel at (column, row) set. */
export function recordedDigitPixel(digit: number, column: number, row: number): boolean {
  const glyph = RECORDED_DIGIT_GLYPHS[digit];
  if (!glyph || column < 0 || column >= RECORDED_DIGIT_WIDTH || row < 0 || row >= RECORDED_DIGIT_HEIGHT) return false;
  return ((glyph[row]! >> (RECORDED_DIGIT_WIDTH - 1 - column)) & 1) === 1;
}
