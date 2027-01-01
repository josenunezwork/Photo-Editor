import { noteGraphicsMemoryRefused, TextureRefusedError } from './textureRefusedError';

/**
 * When the engine asks WebGL for errors. `gl.getError()` waits for the GPU
 * process to finish every queued command, so asking after each call turned a
 * per-layer witness check into a pipeline stall (duplicate x20 then undo x5
 * spent about a second in long tasks).
 *
 * Two kinds of check:
 * - per-call ({@link glCallClean}, {@link throwOnGlCallError}): only in dev
 *   builds or with the debug flag on, where an error is blamed on the exact call.
 * - batch boundary ({@link glBatchClean}, {@link throwOnGlBatchError}): always
 *   runs, once at the end of a whole upload, conversion, allocation or readback,
 *   and before any await that hands the GL queue to other callers, except where the
 *   caller goes by {@link glErrorsSeen}. It drains the queue, so a failed allocation
 *   still reaches the caller's fallback.
 *
 * {@link discardStaleGlErrors} drains the queue at the start of an outermost
 * operation so an earlier caller's error is not blamed on this one. Never call it
 * inside a function a batch may call: it would swallow the batch's own error.
 */

/** Upper bound on one drain; WebGL keeps at most one flag per error kind. */
const MAX_DRAINED_ERRORS = 16;

let override = null as boolean | null;

/** Forces per-call checks on or off; `null` returns to the build default. Tests and debugging only. */
export function setGlPerCallErrorChecks(enabled: boolean | null): void {
  override = enabled;
}

/** True in dev builds or with the debug flag set; false in production. */
export function glPerCallErrorChecksEnabled(): boolean {
  if (override !== null) return override;
  // Set `globalThis.__GIMPSHOP_GL_ERROR_CHECKS__ = true` from the console to get per-call checks in a production build.
  if ((globalThis as { __GIMPSHOP_GL_ERROR_CHECKS__?: unknown }).__GIMPSHOP_GL_ERROR_CHECKS__ === true) return true;
  return import.meta.env.DEV === true;
}

const errorsSeen = new WeakMap<WebGL2RenderingContext, number>();

/**
 * How many errors anybody has found so far. A long read asks at its start and again behind its fence, instead of making the
 * page wait at its submission: an error another caller drained meanwhile may have been its own, so the read then counts
 * as failed too.
 */
export function glErrorsSeen(gl: WebGL2RenderingContext): number {
  return errorsSeen.get(gl) ?? 0;
}

/** The one read of the error flag, so every caller's lack of memory is known to {@link noteGraphicsMemoryRefused}. */
function readGlError(gl: WebGL2RenderingContext): number {
  const error = gl.getError();
  if (error !== gl.NO_ERROR) errorsSeen.set(gl, glErrorsSeen(gl) + 1);
  if (error !== gl.NO_ERROR && error === gl.OUT_OF_MEMORY) noteGraphicsMemoryRefused();
  return error;
}

/** Per-call check: true when the last calls left no error, or when per-call checks are off. */
export function glCallClean(gl: WebGL2RenderingContext): boolean {
  return !glPerCallErrorChecksEnabled() || readGlError(gl) === gl.NO_ERROR;
}

/** Per-call check that throws like the old inline `assertNoGlError`. */
export function throwOnGlCallError(gl: WebGL2RenderingContext, stage: string): void {
  if (!glPerCallErrorChecksEnabled()) return;
  const error = readGlError(gl);
  if (error !== gl.NO_ERROR) throw new Error(stage + ' failed with WebGL error 0x' + error.toString(16) + '.');
}

/** Errors {@link glWorkAccepted} found waiting; the next drain reports them. */
const heldErrors = new WeakMap<WebGL2RenderingContext, number>();

/** Gives an error that was read on somebody's behalf to the next drain. */
export function holdGlError(gl: WebGL2RenderingContext, error: number): void {
  heldErrors.set(gl, error);
}

/** Drains every pending error flag and returns the first, or `NO_ERROR`. */
function drainGlErrors(gl: WebGL2RenderingContext): number {
  let first: number = heldErrors.get(gl) ?? gl.NO_ERROR;
  heldErrors.delete(gl);
  for (let index = 0; index < MAX_DRAINED_ERRORS; index += 1) {
    const error = readGlError(gl);
    if (error === gl.NO_ERROR) break;
    if (first === gl.NO_ERROR) first = error;
    // A lost context reports CONTEXT_LOST_WEBGL once and then nothing useful.
    if (gl.isContextLost()) break;
  }
  return first;
}

/** Batch boundary: always drains the queue; true when it held no error. */
export function glBatchClean(gl: WebGL2RenderingContext): boolean {
  return drainGlErrors(gl) === gl.NO_ERROR;
}

/** Batch boundary that throws on any pending error. */
export function throwOnGlBatchError(gl: WebGL2RenderingContext, stage: string): void {
  const error = drainGlErrors(gl);
  if (error !== gl.NO_ERROR) throw new Error(stage + ' failed with WebGL error 0x' + error.toString(16) + '.');
}

/**
 * Runs `work` and tells whether the graphics card took it: false when it left an error or gave no texture. For work
 * inside somebody else's batch: an error already waiting is not blamed on `work`, and still reaches that batch's own
 * check. Anything else `work` throws is a fault in the program, not a refusal, and is thrown on.
 */
export function glWorkAccepted(gl: WebGL2RenderingContext, work: () => void): boolean {
  const earlier = drainGlErrors(gl);
  let finished = false;
  let accepted = false;
  try {
    work();
    finished = true;
  } catch (error) {
    if (!(error instanceof TextureRefusedError)) throw error;
  } finally {
    accepted = glBatchClean(gl) && finished;
    if (earlier !== gl.NO_ERROR) heldErrors.set(gl, earlier);
  }
  return accepted;
}

/** Batch start: drops errors left by earlier callers so they are not blamed on this operation. */
export function discardStaleGlErrors(gl: WebGL2RenderingContext): void {
  drainGlErrors(gl);
}
