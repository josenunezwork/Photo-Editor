// The camera: which part of the page a clip shows at each moment, as filter expressions for ffmpeg. Pure.
import type { Timeline, View } from './cut';

const GLIDE_SECONDS = 0.9;

interface Size { readonly width: number; readonly height: number }

/** Keeps a view inside the page and in the picture's shape. */
export function clampView(view: View | null, page: Size, out: Size): View {
  const width = Math.min(view?.width ?? page.width, page.width, (page.height * out.width) / out.height);
  const height = (width * out.height) / out.width;
  return { width, x: Math.min(Math.max(view?.x ?? 0, 0), page.width - width), y: Math.min(Math.max(view?.y ?? 0, 0), Math.max(0, page.height - height)) };
}

/** One value over time: it holds, and where the camera glides it eases to the next. */
function overTime(shots: readonly { readonly at: number; readonly glide: boolean; readonly value: number }[]): string {
  let expression = shots.at(-1)!.value.toFixed(3);
  for (let index = shots.length - 1; index > 0; index -= 1) {
    const [from, to] = [shots[index - 1]!, shots[index]!];
    const start = to.at.toFixed(3);
    if (to.glide) {
      const u = `min(1,(t-${start})/${GLIDE_SECONDS.toString()})`;
      const eased = `(${u})*(${u})*(3-2*(${u}))`;
      // The value after the glide is the rest of the expression, so the glide starts from the last held value.
      expression = `(${from.value.toFixed(3)}+((${expression})-${from.value.toFixed(3)})*${eased})`;
    }
    expression = `if(lt(t,${start}),${from.value.toFixed(3)},${expression})`;
  }
  return expression;
}

/** Scales and crops the page so that `out` shows each shot's view. */
export function cameraFilter(shots: Timeline['shots'], page: Size, out: Size): string {
  const views = shots.map((shot) => ({ ...shot, view: clampView(shot.view, page, out) }));
  const track = (key: keyof View): string => overTime(views.map((shot) => ({ at: shot.at, glide: shot.glide, value: shot.view[key] })));
  const zoom = `${out.width.toString()}/(${track('width')})`;
  const side = (length: number): string => `ceil(${length.toString()}*${zoom}/2)*2`;
  const offset = (key: 'x' | 'y', length: number, shown: number): string => `max(0,min((${track(key)})*${zoom},${side(length)}-${shown.toString()}))`;
  return `scale=w='${side(page.width)}':h='${side(page.height)}':eval=frame:flags=lanczos,crop=w=${out.width.toString()}:h=${out.height.toString()}:x='${offset('x', page.width, out.width)}':y='${offset('y', page.height, out.height)}'`;
}
