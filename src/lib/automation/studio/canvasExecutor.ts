/**
 * Opaque Canvas-materializer bridge.  The issuer is intentionally imported
 * only by `ui/canvas/studioCandidateMaterializer`; Studio DTOs never contain a
 * callback, document, history, tab id, or transition token.
 */
import type { StudioDigest, StudioRuntimeSourceV1 } from './contracts';

export interface StudioCanvasExecutorTokenV1 { readonly __studioCanvasExecutor: unique symbol; }
interface Entry { readonly runtime: StudioRuntimeSourceV1; readonly candidateDigest: StudioDigest; readonly previewDigest: StudioDigest; readonly run: () => unknown; used: boolean; }
const entries = new WeakMap<object, Entry>();
export function issueStudioCanvasExecutorV1(input: Readonly<{ runtime: StudioRuntimeSourceV1; candidateDigest: StudioDigest; previewDigest: StudioDigest; run: () => unknown }>): StudioCanvasExecutorTokenV1 { const token = Object.freeze({}) as StudioCanvasExecutorTokenV1; entries.set(token, { ...input, used: false }); return token; }
export function executeStudioCanvasExecutorV1(token: StudioCanvasExecutorTokenV1, expected: Readonly<{ runtime: StudioRuntimeSourceV1; candidateDigest: StudioDigest; previewDigest: StudioDigest }>): boolean {
  const entry = entries.get(token); if (!entry || entry.used || entry.runtime.sourceObject !== expected.runtime.sourceObject || entry.runtime.sourceHistoryObject !== expected.runtime.sourceHistoryObject || entry.runtime.generation !== expected.runtime.generation || entry.runtime.source.sourceDigest !== expected.runtime.source.sourceDigest || entry.runtime.source.sourceRevision !== expected.runtime.source.sourceRevision || entry.candidateDigest !== expected.candidateDigest || entry.previewDigest !== expected.previewDigest) return false;
  entry.used = true; try { const returned = entry.run(); return !(returned && typeof returned === 'object' && typeof (returned as { then?: unknown }).then === 'function'); } catch { return false; }
}
