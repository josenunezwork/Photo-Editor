import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { createCodexCliGeneralImageProviderBackend } from '../generalImageWorker/codexCliProvider';
import type { GeneralImageProviderBackend } from '../generalImageWorker/provider';

const SMOKE_SCENE: LayerProgramWireScene = Object.freeze({
  native: Object.freeze({ width: 1024, height: 1024 }),
  working: Object.freeze({ width: 1024, height: 1024 }),
  backdrop: 'plain',
  subject: Object.freeze({ x: 256, y: 256, width: 512, height: 512 }),
  tilt: 0.5,
  corners: Object.freeze(['bottom-right'] as const),
  logoReference: true,
  toneReference: true,
  upscale: true,
  markRemoval: true,
  localSkills: 'qualified',
  localSkillSegmentation: true,
  inpaintDonorAvailable: true,
  inpaintLamaAvailable: true,
  generativeEditAvailable: true,
  parts: Object.freeze([
    Object.freeze({ pick: 1, id: 'subject', kind: 'product', label: 'Gray box product', box: Object.freeze({ left: 2500, top: 2500, right: 7500, bottom: 7500 }), reliable: true }),
    Object.freeze({ pick: 2, id: 'backdrop', kind: 'backdrop', label: 'White backdrop', box: Object.freeze({ left: 0, top: 0, right: 10_000, bottom: 10_000 }), reliable: true }),
    Object.freeze({ pick: 3, id: 'corner_bottom_right', kind: 'mark', label: 'Red corner badge', box: Object.freeze({ left: 7800, top: 7800, right: 9700, bottom: 9700 }), reliable: true }),
  ]),
});

const SMOKE_ADMITTED_KINDS = new Set(['layer-program-plan', 'layer-program-cannot-meet', 'question']);

function makeSmokePreview() {
  const w = 64, h = 64;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const inside = x >= 16 && x < 48 && y >= 16 && y < 48;
      const badge = x >= 50 && x < 62 && y >= 50 && y < 62;
      const i = (y * w + x) * 4;
      rgba[i] = badge ? 200 : inside ? 120 : 245;
      rgba[i + 1] = badge ? 40 : inside ? 130 : 245;
      rgba[i + 2] = badge ? 40 : inside ? 140 : 245;
      rgba[i + 3] = 255;
    }
  }
  return renderGeneralImagePreviewFromBytes(w, h, rgba, 'source', 'source', 64);
}

/** Builds a minimal LayerProgram plan turn that exercises the full strict schema on the default Ask route. */
export function buildDefaultRouteSmokeRequest(policyId: string, maxModelCostMicros: number): GeneralImageModelRequest {
  return {
    version: GENERAL_IMAGE_PROTOCOL,
    taskId: 'eval-default-route-smoke',
    intentEpoch: 0,
    role: 'planner',
    goal: 'Remove the red corner badge and brighten the product slightly.',
    routingPolicyId: policyId,
    routing: { route: 'routine', reason: 'routine' },
    shareEvidence: true,
    planAllowed: false,
    imageServicesAllowed: true,
    maxImageCostMicros: 0,
    maxModelCostMicros,
    previousProgram: null,
    feedback: '',
    userDirections: [],
    journal: [],
    observations: [],
    step: 1,
    requirements: [{ id: 'req-1', text: 'Remove the red corner badge and brighten the product slightly.', status: 'open' }],
    remainingInspections: 0,
    remainingExperiments: 4,
    assets: [
      { id: 'source', role: 'source', name: 'StudioBox.png', width: 1024, height: 1024 },
      { id: 'ref-logo', role: 'reference', name: 'brand-logo.png', width: 128, height: 64 },
    ],
    previews: [makeSmokePreview()],
    layerProgram: {
      mode: 'plan',
      scene: SMOKE_SCENE,
      refusedRungs: [],
    },
  };
}

export interface DefaultRouteSmokeResult {
  readonly provider: string;
  readonly model: string;
  readonly proposalKind: string;
  readonly elapsedMs: number;
}

/**
 * Runs one real strict-schema LayerProgram plan turn on the default Ask planner route (Codex app-server)
 * before live bench scoring begins, so benches running on agy Gemini never hide a broken default route.
 */
export async function runDefaultRouteLayerProgramSmoke(options: {
  readonly signal: AbortSignal;
  readonly timeoutMs?: number;
  readonly createBackend?: () => GeneralImageProviderBackend;
}): Promise<DefaultRouteSmokeResult> {
  const timeoutMs = options.timeoutMs ?? 90_000;
  const startedAt = Date.now();
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)]);
  const backend = options.createBackend?.()
    ?? createCodexCliGeneralImageProviderBackend({ workerId: 'eval-default-route-smoke', turnTimeoutMs: timeoutMs });
  try {
    const status = await backend.status(signal);
    if (!status.providerReady) {
      throw new Error(`Default-route smoke failed: ${status.provider}/${status.model} is not ready.`);
    }
    const req = buildDefaultRouteSmokeRequest(status.modelRouting.policyId, Math.max(10_000, status.modelRouting.routine.maxCostMicrosPerCall));
    const reply = await backend.propose(req, signal, Date.now() + timeoutMs);
    if (!SMOKE_ADMITTED_KINDS.has(reply.proposal.kind)) {
      throw new Error(`Default-route smoke returned unexpected proposal kind ${reply.proposal.kind}.`);
    }
    return Object.freeze({
      provider: status.provider,
      model: reply.receipt.model,
      proposalKind: reply.proposal.kind,
      elapsedMs: Date.now() - startedAt,
    });
  } catch (error) {
    if (error instanceof GeneralImageModelTurnError) {
      throw new Error(
        `Default-route strict-schema smoke failed (${error.reason}${error.refusalCause ? `/${error.refusalCause}` : ''}${error.detail ? `: ${error.detail}` : ''}).`,
      );
    }
    throw error;
  } finally {
    await backend.close?.();
  }
}
