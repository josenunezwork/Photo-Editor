/**
 * Settings Chrome does not remember for the page: asked for, they come back only when the graphics process has worked off
 * everything sent to it, up to a second behind a large photo. So each is asked for once and then noted as it is set. The
 * setters of the context itself are watched, so that no call anywhere can pass unnoticed.
 */
type Setting = 'SCISSOR_BOX' | 'COLOR_CLEAR_VALUE' | 'COLOR_WRITEMASK'
  | 'PACK_ALIGNMENT' | 'PACK_ROW_LENGTH' | 'PACK_SKIP_PIXELS' | 'PACK_SKIP_ROWS'
  | 'UNPACK_ROW_LENGTH' | 'UNPACK_IMAGE_HEIGHT' | 'UNPACK_SKIP_PIXELS' | 'UNPACK_SKIP_ROWS' | 'UNPACK_SKIP_IMAGES';

const PIXEL_STORE: readonly Setting[] = ['PACK_ALIGNMENT', 'PACK_ROW_LENGTH', 'PACK_SKIP_PIXELS', 'PACK_SKIP_ROWS',
  'UNPACK_ROW_LENGTH', 'UNPACK_IMAGE_HEIGHT', 'UNPACK_SKIP_PIXELS', 'UNPACK_SKIP_ROWS', 'UNPACK_SKIP_IMAGES'];

const remembered = new WeakMap<WebGL2RenderingContext, Map<number, unknown>>();
const seenThere = new WeakMap<WebGL2RenderingContext, WeakSet<object>>();

function watch(gl: WebGL2RenderingContext): Map<number, unknown> {
  const notes = new Map<number, unknown>();
  remembered.set(gl, notes);
  // A lost context takes no settings, and the one that replaces it starts from the defaults.
  gl.canvas.addEventListener('webglcontextlost', () => { notes.clear(); seenThere.delete(gl); });
  const note = (field: number, value: unknown) => { if (gl.isContextLost()) notes.clear(); else notes.set(field, value); };
  const { scissor, clearColor, colorMask, pixelStorei } = gl;
  const kept = new Set<number>(PIXEL_STORE.map((name) => gl[name]));
  // What the card refuses is not noted: it keeps the setting it had.
  const taken = (field: number, value: unknown) => Number.isInteger(value)
    && (field === gl.PACK_ALIGNMENT ? [1, 2, 4, 8].includes(value as number) : (value as number) >= 0);
  gl.scissor = (x, y, width, height) => { scissor.call(gl, x, y, width, height); if (width >= 0 && height >= 0) note(gl.SCISSOR_BOX, [x, y, width, height]); };
  gl.clearColor = (red, green, blue, alpha) => { clearColor.call(gl, red, green, blue, alpha); note(gl.COLOR_CLEAR_VALUE, [red, green, blue, alpha]); };
  gl.colorMask = (red, green, blue, alpha) => { colorMask.call(gl, red, green, blue, alpha); note(gl.COLOR_WRITEMASK, [red, green, blue, alpha]); };
  gl.pixelStorei = (field, value) => { pixelStorei.call(gl, field, value); if (kept.has(field) && taken(field, value)) note(field, value); };
  return notes;
}

const isStandIn = (gl: WebGL2RenderingContext): boolean => typeof WebGL2RenderingContext === 'undefined' || !(gl instanceof WebGL2RenderingContext);

/**
 * Whether something its owner keeps for later, and alone deletes, still belongs to this context. `ask` is `gl.isTexture` or
 * the like, which waits; once it said yes, only a lost context can change that.
 */
export function isStillThere(gl: WebGL2RenderingContext, handle: object, ask: () => boolean): boolean {
  if (isStandIn(gl)) return ask();
  if (!remembered.has(gl)) watch(gl);
  let seen = seenThere.get(gl);
  if (seen?.has(handle)) return !gl.isContextLost();
  if (!ask()) return false;
  if (!seen) seenThere.set(gl, seen = new WeakSet());
  seen.add(handle);
  return true;
}

/** `gl.getParameter` for a setting above, without the wait. Anything else, and a stand-in for a context, is asked as ever. */
export function rememberedParameter(gl: WebGL2RenderingContext, field: number): unknown {
  if (isStandIn(gl)) return (gl as WebGL2RenderingContext).getParameter(field);
  const notes = remembered.get(gl) ?? watch(gl);
  if (notes.has(field)) return notes.get(field);
  const value: unknown = gl.getParameter(field);
  if (watched(gl, field) && value !== null) notes.set(field, value);
  return value;
}

function watched(gl: WebGL2RenderingContext, field: number): boolean {
  return field === gl.SCISSOR_BOX || field === gl.COLOR_CLEAR_VALUE || field === gl.COLOR_WRITEMASK || PIXEL_STORE.some((name) => gl[name] === field);
}
