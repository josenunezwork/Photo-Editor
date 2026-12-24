/**
 * Source alpha from here up is solid: some background removers leave 251 to 254 all over a product. Over white, in linear
 * light, such a pixel lifts black to about level 34, which showed as a grid on a black product.
 */
export const SOURCE_SOLID_ALPHA = 250;

/** A photo's own alpha byte as the coverage to draw it with. */
export function solidSourceAlpha(alpha: number): number {
  return alpha >= SOURCE_SOLID_ALPHA ? 255 : alpha;
}
