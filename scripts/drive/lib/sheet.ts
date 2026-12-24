// The two pictures made of pictures: frames of one movement as a strip, and before/after pairs. Both are plain HTML
// that the driven browser photographs, so nothing else on the machine is needed. Pure: no browser, no file system.
import type { Box, DrivePicture } from './runner';

export interface TimedFrame {
  /** A JPEG of the whole window, base64. */
  readonly data: string;
  /** Milliseconds, wall clock. */
  readonly at: number;
}

export interface SheetHtml {
  readonly html: string;
  /** The window width the sheet is laid out for, CSS pixels. */
  readonly width: number;
}

const GAP = 12;
const STRIP_WIDTH = 1600;
const STRIP_CELL_WIDTH = 520;
const PAIR_WIDTH = 760;

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/gu, (char) => `&#${char.charCodeAt(0).toString()};`);
}

function sheet(title: string, width: number, body: string): SheetHtml {
  return {
    width: width + 2 * GAP,
    html: `<!doctype html><meta charset="utf-8"><style>
*{box-sizing:border-box}body{margin:0;padding:${GAP.toString()}px;background:#77777c;color:#fff;font:13px/18px -apple-system,system-ui,sans-serif}
h1{font-size:14px;margin:0 0 ${GAP.toString()}px}.grid{display:flex;flex-wrap:wrap;gap:${GAP.toString()}px}.cut{position:relative;overflow:hidden;background:#000}
.cut img{position:absolute;max-width:none}.pair{display:flex;gap:${GAP.toString()}px;margin-bottom:20px}.pair.wide{flex-direction:column}.pair img{display:block;max-width:100%}
.none{padding:40px;background:#55555a}p{margin:0 0 4px}</style><h1>${escapeHtml(title)}</h1>${body}`,
  };
}

/**
 * `count` frames spread evenly from `from` to `to` (milliseconds, wall clock). The browser sends a frame only when it
 * has painted, so a moment shows the last one painted by then; `same` marks one already shown in the cell before.
 */
export function pickFrames(frames: readonly TimedFrame[], from: number, to: number, count: number): { ms: number; frame: TimedFrame; same: boolean }[] {
  if (frames.length === 0) throw new Error('the browser sent no frame for the strip');
  let last = null as TimedFrame | null;
  return Array.from({ length: count }, (_, index) => {
    const at = from + ((to - from) * index) / (count - 1);
    const frame = [...frames].reverse().find((entry) => entry.at <= at) ?? frames[0]!;
    const same = frame === last;
    last = frame;
    return { ms: Math.round(at - from), frame, same };
  });
}

/** The strip: each picked frame cut to `box`, left to right and then down, its time under it. */
export function stripSheet(title: string, picked: ReturnType<typeof pickFrames>, box: Box, window: { width: number; height: number }): SheetHtml {
  const zoom = Math.min(1, STRIP_CELL_WIDTH / box.width);
  const width = Math.max(120, box.width * zoom);
  const columns = Math.max(1, Math.min(picked.length, Math.floor((STRIP_WIDTH + GAP) / (width + GAP))));
  const px = (value: number): string => `${(value * zoom).toFixed(2)}px`;
  const cells = picked.map(({ ms, frame, same }) => `<div style="width:${width.toFixed(2)}px"><div class="cut" style="width:${px(box.width)};height:${px(box.height)}">`
    + `<img src="data:image/jpeg;base64,${frame.data}" style="width:${px(window.width)};height:${px(window.height)};left:${px(-box.x)};top:${px(-box.y)}"></div>`
    + `${ms.toString()} ms${same ? ' (same frame)' : ''}</div>`);
  return sheet(title, Math.ceil(Math.max(columns * (width + GAP) - GAP, 240)), `<div class="grid">${cells.join('')}</div>`);
}

export interface PicturePair {
  readonly file: string;
  readonly before: DrivePicture | null;
  readonly after: DrivePicture | null;
}

function windowText(picture: DrivePicture): string {
  return `${picture.window.width.toString()}x${picture.window.height.toString()} at ${picture.window.scale.toString()}x, ${picture.window.theme ?? 'no theme'}`;
}

/**
 * Pairs the pictures of two runs of the same steps by file name. Throws when a pair was taken in windows of different
 * sizes or themes: the difference on the sheet would be the window's, not the change's. A part may differ in size.
 */
export function pairPictures(before: readonly DrivePicture[], after: readonly DrivePicture[]): PicturePair[] {
  const files = [...new Set([...before, ...after].map((picture) => picture.file))].sort();
  return files.map((file) => {
    const pair = { file, before: before.find((picture) => picture.file === file) ?? null, after: after.find((picture) => picture.file === file) ?? null };
    if (pair.before && pair.after && windowText(pair.before) !== windowText(pair.after)) {
      throw new Error(`refusing to pair ${file}: before is ${windowText(pair.before)}, after is ${windowText(pair.after)}`);
    }
    return pair;
  });
}

/** One sheet of pairs, side by side; a picture much wider than high goes above its partner instead. `bytes` are PNGs. */
export function pairSheet(title: string, pairs: readonly (PicturePair & { readonly beforeBytes: Buffer | null; readonly afterBytes: Buffer | null })[]): SheetHtml {
  const isWide = (size: DrivePicture['size']): boolean => size.width > size.height * 2.4;
  const widths = pairs.flatMap((pair) => [pair.before, pair.after]).map((picture) => (picture ? picture.size.width / (isWide(picture.size) ? 2 : 1) : 0));
  // As narrow as the widest picture allows, so that a small part's pair stands close together.
  const column = Math.min(PAIR_WIDTH, Math.max(260, Math.ceil(Math.max(...widths))));
  const rows = pairs.map((pair) => {
    const shown = pair.after ?? pair.before!;
    const wide = isWide(shown.size);
    const same = pair.beforeBytes && pair.afterBytes ? pair.beforeBytes.equals(pair.afterBytes) : false;
    const cell = (label: string, picture: DrivePicture | null, bytes: Buffer | null): string => {
      const width = wide ? 2 * column + GAP : column;
      const size = picture ? `, ${Math.round(picture.size.width).toString()}x${Math.round(picture.size.height).toString()}` : '';
      return `<div style="width:${width.toString()}px"><p><b>${label}</b>${size}</p>${picture && bytes
        ? `<img src="data:image/png;base64,${bytes.toString('base64')}" style="width:${picture.size.width.toString()}px">` : '<div class="none">No picture: this run stopped before it.</div>'}</div>`;
    };
    return `<p>${escapeHtml(pair.file)} (${escapeHtml(windowText(shown))})${same ? ', identical' : ''}</p>`
      + `<div class="pair${wide ? ' wide' : ''}">${cell('Before', pair.before, pair.beforeBytes)}${cell('After', pair.after, pair.afterBytes)}</div>`;
  });
  return sheet(title, 2 * column + GAP, rows.join(''));
}
