/** A corner zone reaches this far into the frame from each corner. */
const ZONE = 0.25;
/** Saturation (largest minus smallest channel) a flat graphic's ink must reach. */
const INK_CHROMA = 80;
/** Largest per-channel spread of a flat ink patch; photographed surfaces vary more. */
const INK_SPREAD = 10;
/** Shortest side of a patch, as a share of the frame's shorter edge; thinner is a rule or a seam, not a badge. */
const INK_THICKNESS = 0.01;
/** Smallest patch, as a share of the frame, worth calling a graphic. */
const INK_AREA = 0.0003;

export interface CornerGraphic { readonly box: { x: number; y: number; width: number; height: number }; readonly corner: string; readonly area: number }

/**
 * Finds a flat, saturated, compact patch lying wholly inside a corner of the frame: a vendor badge. Unlike the
 * detached-mark proposal it does not need plain backdrop around the patch, so it also finds a badge the product's
 * shadow reaches. A photographed surface is never this flat, and a product part does not sit whole in a corner.
 */
export function proposeCornerGraphics(photo: { readonly width: number; readonly height: number; readonly rgba: Uint8Array | Uint8ClampedArray }): CornerGraphic[] {
  const { width, height, rgba } = photo;
  const zw = Math.floor(width * ZONE), zh = Math.floor(height * ZONE);
  const found: CornerGraphic[] = [];
  if (zw < 8 || zh < 8) return found;
  const seen = new Uint8Array(zw * zh), stack: number[] = [];
  for (const [corner, ox, oy, innerX, innerY] of [
    ['top-left', 0, 0, zw - 1, zh - 1], ['top-right', width - zw, 0, 0, zh - 1],
    ['bottom-left', 0, height - zh, zw - 1, 0], ['bottom-right', width - zw, height - zh, 0, 0]] as const) {
    seen.fill(0);
    const ink = (zx: number, zy: number) => {
      const p = ((oy + zy) * width + ox + zx) * 4;
      return Math.max(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!) - Math.min(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!) >= INK_CHROMA;
    };
    for (let seed = 0; seed < zw * zh; seed += 1) {
      if (seen[seed] || !ink(seed % zw, Math.floor(seed / zw))) continue;
      let area = 0, x0 = zw, y0 = zh, x1 = -1, y1 = -1, inner = false;
      const sum = [0, 0, 0], squares = [0, 0, 0];
      seen[seed] = 1;
      stack.push(seed);
      while (stack.length) {
        const i = stack.pop()!, x = i % zw, y = (i - x) / zw, p = ((oy + y) * width + ox + x) * 4;
        area += 1;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        if (x === innerX || y === innerY) inner = true;
        for (let c = 0; c < 3; c += 1) { sum[c]! += rgba[p + c]!; squares[c]! += rgba[p + c]! ** 2; }
        for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]] as const) {
          if (nx < 0 || ny < 0 || nx >= zw || ny >= zh || seen[ny * zw + nx] || !ink(nx, ny)) continue;
          seen[ny * zw + nx] = 1;
          stack.push(ny * zw + nx);
        }
      }
      if (inner || area < width * height * INK_AREA) continue;
      const boxArea = (x1 - x0 + 1) * (y1 - y0 + 1);
      if (area < boxArea * 0.4) continue;
      if (Math.min(x1 - x0 + 1, y1 - y0 + 1) < Math.min(width, height) * INK_THICKNESS) continue;
      const spread = Math.max(...sum.map((s, c) => Math.sqrt(Math.max(0, squares[c]! / area - (s / area) ** 2))));
      if (spread > INK_SPREAD) continue;
      found.push({ box: { x: ox + x0, y: oy + y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }, corner, area });
    }
  }
  return found;
}

/** Least per-channel distance from the new backdrop at which a rendered pixel is ink rather than the backdrop itself. */
const BACKDROP_DISTANCE = 40;

/**
 * True when a corner badge of the source is still drawn in a framed render: at least a fifth of the pixels its box
 * maps to (output = source x scale + translate) are still ink. A badge the outline left out renders as background,
 * and a saturated backdrop (pass it as `background`) is not ink however strong its colour.
 */
export function cornerGraphicRendered(
  source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array | Uint8ClampedArray },
  transform: { readonly scale: number; readonly translateX: number; readonly translateY: number },
  output: { readonly width: number; readonly height: number; readonly rgba: Uint8Array | Uint8ClampedArray },
  background?: readonly [number, number, number] | null,
): boolean {
  return proposeCornerGraphics(source).some(({ box }) => {
    const x0 = Math.max(0, Math.floor(box.x * transform.scale + transform.translateX));
    const y0 = Math.max(0, Math.floor(box.y * transform.scale + transform.translateY));
    const x1 = Math.min(output.width, Math.ceil((box.x + box.width) * transform.scale + transform.translateX));
    const y1 = Math.min(output.height, Math.ceil((box.y + box.height) * transform.scale + transform.translateY));
    let ink = 0;
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
      const p = (y * output.width + x) * 4, r = output.rgba[p]!, g = output.rgba[p + 1]!, b = output.rgba[p + 2]!;
      if (Math.max(r, g, b) - Math.min(r, g, b) < INK_CHROMA) continue;
      if (background && Math.max(Math.abs(r - background[0]), Math.abs(g - background[1]), Math.abs(b - background[2])) < BACKDROP_DISTANCE) continue;
      ink += 1;
    }
    return x1 > x0 && y1 > y0 && ink * 5 >= (x1 - x0) * (y1 - y0);
  });
}
