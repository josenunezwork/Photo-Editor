/** Exact stage response bindings do not turn private intermediates into editor candidates. */
import { sha256Text } from '@/lib/automation/core/digest';
import { digestGeneralImagePixels } from './pixelDigest';
import {
  createGeneralImageIntermediateTaskAdmission,
  parseGeneralImageIntermediateGenerateRequest, parseGeneralImageIntermediateGenerateResult,
  parseGeneralImageIntermediateReviewRequest, parseGeneralImageIntermediateReviewResult,
  parseGeneralImageIntermediateComposeRequest, parseGeneralImageIntermediateComposeResult,
} from './intermediateTaskProtocol';
import type { GeneralImageIntermediateArtifact } from './intermediateArtifactTypes';
import type { GeneralImageIntermediateTaskWorkerPort } from './intermediateTaskTypes';

interface Retained {
  readonly artifact: GeneralImageIntermediateArtifact;
  readonly protectionMaskSha256: string | null;
  readonly programDigest: string | null;
  readonly useId: string | null;
}
function admitted<T>(value: T | null): T { if (value === null) throw new Error('The image worker returned an invalid intermediate response.'); return value; }
function current(signal: AbortSignal): void { if (signal.aborted) throw new DOMException('Intermediate task cancelled.', 'AbortError'); }
export function createGeneralImageIntermediateTaskClient(request: (path: string, body: unknown, signal: AbortSignal) => Promise<unknown>) {
  const retained = new Map<string, Retained>();
  const active = new Map<string, object>();
  function begin(taskId: string): object {
    if (active.has(taskId) || !retained.has(taskId) && retained.size >= 128) throw new Error('Intermediate task transport is unavailable.');
    const token = {}; active.set(taskId, token); return token;
  }
  function live(taskId: string, token: object, signal: AbortSignal): void {
    current(signal); if (active.get(taskId) !== token) throw new Error('Intermediate task transport is stale.');
  }
  const port: GeneralImageIntermediateTaskWorkerPort = {
    async generateIntermediate(input, signal) {
      const sent = admitted(parseGeneralImageIntermediateGenerateRequest(input));
      if (retained.has(sent.taskId)) throw new Error('An intermediate is already retained for this task.');
      const token = begin(sent.taskId);
      try {
        current(signal);
        const binding = admitted(await createGeneralImageIntermediateTaskAdmission(sent.source, sent.mask));
        live(sent.taskId, token, signal);
        const result = admitted(parseGeneralImageIntermediateGenerateResult(await request('intermediate/generate', sent, signal)));
        live(sent.taskId, token, signal);
        if (result.taskId !== sent.taskId || result.intentEpoch !== sent.intentEpoch || result.artifact.sourceSha256 !== binding.sourceSha256
          || result.artifact.finalSupportSha256 !== binding.finalSupportSha256 || result.artifact.width !== sent.source.width || result.artifact.height !== sent.source.height) throw new Error('The image worker substituted the intermediate source.');
        retained.set(sent.taskId, { artifact: result.artifact, protectionMaskSha256: sent.mask === null ? null : binding.finalSupportSha256, programDigest: null, useId: null });
        return result;
      } catch (error) { retained.delete(sent.taskId); throw error; }
      finally { if (active.get(sent.taskId) === token) active.delete(sent.taskId); }
    },
    async reviewIntermediate(input, signal) {
      const sent = admitted(parseGeneralImageIntermediateReviewRequest(input)), held = retained.get(sent.taskId);
      if (!held || held.useId !== null || held.artifact.artifactId !== sent.artifactId || held.artifact.intentEpoch !== sent.intentEpoch) throw new Error('The intermediate is not available for review.');
      const token = begin(sent.taskId);
      try {
        current(signal);
        const programDigest = await sha256Text(sent.program);
        live(sent.taskId, token, signal);
        const result = admitted(parseGeneralImageIntermediateReviewResult(await request('intermediate/review', sent, signal)));
        live(sent.taskId, token, signal);
        if (result.taskId !== sent.taskId || result.intentEpoch !== sent.intentEpoch || result.artifactId !== sent.artifactId
          || result.state.width !== held.artifact.width || result.state.height !== held.artifact.height) throw new Error('The image worker substituted the intermediate review.');
        if (result.verdict === 'usable') retained.set(sent.taskId, { artifact: held.artifact, protectionMaskSha256: held.protectionMaskSha256, programDigest, useId: result.useId });
        else retained.delete(sent.taskId);
        return result;
      } catch (error) { retained.delete(sent.taskId); throw error; }
      finally { if (active.get(sent.taskId) === token) active.delete(sent.taskId); }
    },
    async composeIntermediate(input, signal) {
      const sent = admitted(parseGeneralImageIntermediateComposeRequest(input)), held = retained.get(sent.taskId);
      if (!held || !held.programDigest || held.useId !== sent.useId || held.artifact.artifactId !== sent.artifactId || held.artifact.intentEpoch !== sent.intentEpoch) throw new Error('The reviewed intermediate is unavailable.');
      const token = begin(sent.taskId); retained.delete(sent.taskId);
      try {
        current(signal);
        const result = admitted(parseGeneralImageIntermediateComposeResult(await request('intermediate/compose', sent, signal)));
        live(sent.taskId, token, signal);
        if (result.workingOutput && (!sent.compositeOutputVersion || result.workingOutput.sourceSha256 !== held.artifact.sourceSha256 || result.workingOutput.protectionMaskSha256 !== held.protectionMaskSha256) || result.taskId !== sent.taskId || result.intentEpoch !== sent.intentEpoch || result.state.useId !== sent.useId
          || result.lineage.artifactId !== sent.artifactId || result.lineage.artifactPixelDigest !== held.artifact.pixelDigest
          || result.lineage.grantDigest !== held.artifact.grantDigest || result.lineage.finalSupportSha256 !== held.artifact.finalSupportSha256
          || result.lineage.programDigest !== held.programDigest || result.pixels.width !== held.artifact.width || result.pixels.height !== held.artifact.height
          || await digestGeneralImagePixels(result.pixels) !== result.lineage.finalPixelDigest) throw new Error('The image worker substituted the intermediate final.');
        live(sent.taskId, token, signal);
        return result;
      } finally { if (active.get(sent.taskId) === token) active.delete(sent.taskId); }
    },
  };
  return { port, forget(taskId: string): void { retained.delete(taskId); active.delete(taskId); } };
}
