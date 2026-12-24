import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { classifyPatchFeasibility, countPatchFeasibility, type PatchFeasibility } from '@/lib/automation/generalImage/feasibilityClassifier';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import { encodePngBytes, readImageRgba } from '../engine-eval/imageIo';
import { decodePilotCandidateImage } from '../engine-eval/imggenPilotRegistration';
import { maskCrop, removalMaskAtlas } from '../engine-eval/removalMaskAtlas';
import { developmentPath } from '../engine-eval/removalPhysicsBank';
import { resolveRehearsalRemoval, type RehearsalCase } from '../engine-eval/rehearseStructuredRemoval';
import { writeBatchTriage, type TriagePhoto } from './batchTriage';
import { measureCatalogueRails } from './catalogueRailCrossings';
import { CATALOGUE_REMOVAL_COPY } from './catalogueRemovalCopy';
import type { CohortInk } from './cohortGhostSuppression';
import { groundCatalogueRemoval, runCatalogueRemoval, unpackCohortSupport } from './cohortMaskEngine';
import { cohortMaskPython, resolveLocalRemovalWorker, startCatalogueWorker } from './cohortMaskIO';
import { finishCleanPlate, prepareCleanPlate, registerCleanPlate, type CleanPlatePlan, type CleanPlateRoute } from './generatedCleanPlate';
import { cleanPlateDigest } from './generatedCleanPlateReview';
import { PaidBatch, batchLedgerSpend, collectBatchJob, createAiKeysBatchRunner, pendingBatchJobs, type BatchJobRunner, type PaidBatchOutcome } from '../generalImageWorker/geminiBatchImageService';
import { cleanPlateSpendCap, openCleanPlateLedger, isRetryableCleanPlateEmptyReply } from './generatedCleanPlateSpend';
import { QUALITY_REFUSED } from '@/lib/run/quality/words';
import type { RunQuality } from '../quality/choose';
import { cropRecord, type CropDoor, type CropLeaves } from '../quality/cropDoor';
import { projectCatalogueFootprint, reviewCatalogueDraft } from './shopReadyRubric';
import { checkThroughInkPrint, readThroughInkPrint, type ThroughInkPrint } from './throughInkPrint';

type Stage = 'sibling' | 'cohort' | 'clean-plate';
/** `plate` says how a clean plate was sent: route, model, why it kept the envelope, and the size of what left the device. */
type Attempt = { readonly draft?: Raster; readonly accepted?: boolean; readonly reason?: string; readonly evidence?: unknown;
  readonly plate?: ReturnType<typeof plateFacts> };
/** 'envelope' sends every plate the earlier way (Nano Banana 2.1); 'auto' is the Nano Banana 3 hard mask where it fits. */
export type CleanPlateRouteChoice = 'auto' | 'envelope';

function plateFacts(plan: CleanPlatePlan) {
  return { route: plan.route, model: plan.payload.model, ...(plan.envelopeReason ? { envelopeReason: plan.envelopeReason } : {}),
    ...(plan.samePhotoReference ? { samePhotoReference: [plan.samePhotoReference.width, plan.samePhotoReference.height] } : {}), sent: plan.sent };
}
type ReviewStatus = 'completed' | 'review' | 'needs-clean-source';
type Decision = {
  readonly status: ReviewStatus;
  readonly selected: Stage | null;
  readonly reason?: string;
  readonly feasibility?: PatchFeasibility;
  readonly attempts: Partial<Record<Stage, Omit<Attempt, 'draft'>>>;
  readonly candidateSha256?: string;
};

/** The product print seen through a see-through overlay, on the native grid; null for opaque ink or a bare surface. */
export function catalogueThroughInkPrint(native: Raster, support: Pick<Removal['support'], 'ink' | 'footprint'>, permission: Uint8Array) {
  return support.footprint ? readThroughInkPrint(native, support.footprint.map(value => value === 255 ? 1 : 0), support.ink, permission) : null;
}

/**
 * Any draft, from any stage, keeps the product's own print seen through a see-through overlay
 * (docs/adr/0253-draft-adr-bannerprint-seller-banners-are-removed-only-as-a.md). A draft that changed it, or any draft under lettering too thin to read through, is
 * refused and never written, so the photo is held with the overlay intact rather than half removed.
 */
export function guardProductPrint(attempt: Attempt, print: ThroughInkPrint | null): Attempt {
  if (!print || !attempt.draft) return attempt;
  const check = checkThroughInkPrint(print, attempt.draft);
  const evidence = { ...(attempt.evidence && typeof attempt.evidence === 'object' ? attempt.evidence : { stage: attempt.evidence }), throughInkPrint: check };
  if (check.kept) return { ...attempt, evidence };
  const { draft: _refused, ...refused } = attempt;
  return { ...refused, accepted: false, reason: check.unreadable ? 'product-print-unreadable' : 'product-print-changed', evidence };
}

export async function routeCatalogueRemoval(feasibility: PatchFeasibility, stages: {
  readonly sibling: () => Promise<Attempt>;
  readonly local: () => Promise<Attempt>;
  readonly paid?: () => Promise<Attempt>;
}): Promise<{ decision: Decision; draft?: Raster }> {
  const attempts: Decision['attempts'] = {};
  if (feasibility.feasibilityClass === 'needs-clean-source') {
    return { decision: { status: 'needs-clean-source', selected: null, reason: feasibility.reasonCode, feasibility, attempts } };
  }
  const order = [['sibling', stages.sibling], ['cohort', stages.local], ['clean-plate', stages.paid]] as const;
  let reviewDraft: Raster | undefined;
  let reason: string | undefined;
  for (const [stage, run] of order) {
    if (!run) continue;
    const { draft, ...attempt } = await run();
    attempts[stage] = attempt;
    if (attempt.accepted && draft) {
      return { decision: { status: 'completed', selected: stage, feasibility, attempts }, draft };
    }
    reviewDraft = draft ?? reviewDraft;
    reason = attempt.reason ?? 'shop-ready-review';
  }
  return { decision: { status: 'review', selected: null, reason, feasibility, attempts }, draft: reviewDraft };
}

type MaskRow = {
  readonly path: string;
  readonly sha: string;
  readonly labelled: boolean;
  readonly productHandles?: readonly string[];
  readonly cohort?: string;
  readonly reason?: string;
  readonly sourcePngSha256?: string;
  readonly maskSha256?: string;
  readonly inkEvidenceSha256?: string;
  readonly case?: RehearsalCase;
};
type SiblingRow = {
  readonly id: string;
  readonly sourceSha256: string;
  readonly maskSha256?: string;
  readonly candidateSha256?: string;
  readonly nativeRingP90?: number;
  readonly noiseFloor?: number;
  readonly reason?: string;
};
type Plan = { readonly rows: MaskRow[]; readonly cohorts: Record<string, { inkRgb: CohortInk['rgb']; opacity: number }> };
type SpendLedger = Awaited<ReturnType<typeof openCleanPlateLedger>>;

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(await developmentPath(path), 'utf8')) as T;
}

async function saveJson(path: string, value: unknown) {
  await writeFile(await developmentPath(path, true), JSON.stringify(value) + '\n', { flag: 'wx' });
}

function caseId(row: MaskRow) {
  const id = row.case?.id;
  if (!id || !/^v2-catalogue-mask-\d{4}$/u.test(id)) throw new Error('Invalid catalogue case ID.');
  return id;
}

async function loadRemoval(out: string, row: MaskRow, ink: CohortInk) {
  const directory = await developmentPath(join(out, 'cases', caseId(row)));
  const source = await developmentPath(join(directory, 'source.png'));
  if (cleanPlateDigest(await readFile(source)) !== row.sourcePngSha256 || !row.maskSha256) {
    throw new Error('Catalogue source or mask identity differs from preparation.');
  }
  const packed = await readImageRgba(await developmentPath(join(directory, 'cohort-mask.png')), row.maskSha256);
  const ground = await groundCatalogueRemoval(row.case!, directory, source);
  const { native, working, scene, near } = ground;
  if (packed.width !== native.width || packed.height !== native.height) throw new Error('Catalogue mask grid differs from the source.');
  const support = { ...unpackCohortSupport(packed), ink };
  const atlas = removalMaskAtlas(scene.toPartAtlas(), 'planted-mark', native, working, support.mask, support.protectedPixels);
  const { matte } = resolveRehearsalRemoval(atlas.atlas, near, native === working ? 'none' : 'preserve-hf', true);
  return { directory, ground, support, atlas, matte };
}
type Removal = Awaited<ReturnType<typeof loadRemoval>>;

async function classifyCatalogueRemoval({ directory, ground, support }: Removal, expectedInkSha256: string) {
  const { native, working, scene } = ground;
  const evidence = await readImageRgba(await developmentPath(join(directory, 'cohort-ink-evidence.png')), expectedInkSha256);
  if (evidence.width !== native.width || evidence.height !== native.height) throw new Error('Catalogue ink evidence grid differs from the source.');
  // An opaque occluder can cover the very landmark the write fence protects.
  // This atlas supplies classification evidence and is never used to render.
  const ink = Uint8Array.from({ length: native.width * native.height }, (_, i) => evidence.data[4 * i]!);
  const observation = removalMaskAtlas(scene.toPartAtlas(), 'planted-mark', native, working, ink);
  const { matte } = resolveRehearsalRemoval(observation.atlas, ground.near, native === working ? 'none' : 'preserve-hf', true);
  const core = matte.reliable ? maskCrop(observation.work, working.width, matte.roi) : undefined;
  return classifyPatchFeasibility({ sourceLongest: Math.max(native.width, native.height),
    ...(core ? { patch: { source: working, roi: matte.roi, matte: core, sceneModel: scene, ink: support.ink } } : {}) });
}

async function reviewSibling(out: string, row: MaskRow, sibling: SiblingRow | undefined,
  { ground, support, atlas, matte }: Removal): Promise<Attempt> {
  if (!sibling?.candidateSha256) return { reason: sibling?.reason ?? 'no-registered-sibling' };
  const { nativeRingP90, noiseFloor } = sibling;
  if (sibling.sourceSha256 !== row.sha || sibling.maskSha256 !== row.maskSha256
    || nativeRingP90 === undefined || noiseFloor === undefined
    || !Number.isFinite(nativeRingP90) || !Number.isFinite(noiseFloor)
    || nativeRingP90 < 0 || noiseFloor < 1 || nativeRingP90 > noiseFloor) {
    return { reason: 'sibling-registration-not-witnessed', evidence: { nativeRingP90, noiseFloor } };
  }
  const draft = await readImageRgba(await developmentPath(join(out, 'siblings', caseId(row) + '.png')), sibling.candidateSha256);
  const { native, working } = ground;
  let preview = draft;
  if (native !== working) {
    const pixels = downsampleWholePhotoRgba(draft.data, draft.width, draft.height, working.width, working.height);
    const data = working.data.slice();
    for (let i = 0; i < atlas.work.length; i++) {
      const p = i * 4;
      if (atlas.work[i] === 255 && data[p + 3] === 255) data.set(pixels.subarray(p, p + 3), p);
    }
    preview = { ...working, data };
  }
  const sameGrid = native === working;
  const rails = measureCatalogueRails({ working, draft: preview, matte, permission: atlas.work,
    protectedPixels: atlas.workProtected, ...(sameGrid ? {} : {
      native: { source: native, draft, permission: atlas.limit, protectedPixels: support.protectedPixels },
    }) });
  const nativeReview = await reviewCatalogueDraft({ source: native, draft, permission: atlas.limit,
    protectedPixels: support.protectedPixels, footprint: support.footprint, ink: support.ink, rails: rails.measureNative });
  const previewReview = sameGrid ? nativeReview : await reviewCatalogueDraft({ source: working, draft: preview, permission: atlas.work,
    protectedPixels: atlas.workProtected, footprint: projectCatalogueFootprint(support.footprint, native, working),
    ink: support.ink, rails: rails.measurePreview });
  return { draft: nativeReview.final.gates.scopeAndAlpha && previewReview.final.gates.scopeAndAlpha ? draft : undefined,
    accepted: nativeReview.final.shopReady && previewReview.final.shopReady,
    evidence: { nativeRingP90, noiseFloor, native: nativeReview.final, preview: previewReview.final } };
}

export async function tryCleanPlate(id: string, { ground, support, atlas, matte }: {
  ground: Pick<Removal['ground'], 'native' | 'working'>;
  support: Pick<Removal['support'], 'ink' | 'protectedPixels' | 'footprint'>;
  atlas: Pick<Removal['atlas'], 'limit' | 'work' | 'workProtected'>;
  matte: Removal['matte'];
},
  ledger: () => Promise<SpendLedger>, route: CleanPlateRouteChoice = 'auto', leaves?: CropLeaves): Promise<Attempt> {
  const { native } = ground;
  const plan = prepareCleanPlate(native, atlas.limit, { ...support, route });
  if (!plan) return { reason: 'no-admitted-clean-plate-crop' };
  const opened = await ledger();
  const first = await (leaves ? opened.generate(id, plan.quote, plan.payload, undefined, { leaves }) : opened.generate(id, plan.quote, plan.payload));
  if (!first) return { reason: leaves?.why ? 'clean-plate-' + leaves.why : 'clean-plate-reservation-denied' };
  const firstSpend = { micros: first.micros, status: first.status, durationMs: first.durationMs };
  let call = first;
  let spend: typeof firstSpend & { attempts?: readonly typeof firstSpend[]; retryDenied?: 'cap-or-ledger' } = firstSpend;
  if (isRetryableCleanPlateEmptyReply(first.reply, plan.quote)) {
    const retry = await opened.generate(id, plan.quote, plan.payload, undefined, { attempt: 2, ...(leaves ? { leaves } : {}) });
    if (retry) {
      call = retry;
      const retrySpend = { micros: retry.micros, status: retry.status, durationMs: retry.durationMs };
      spend = { micros: first.micros + retry.micros, status: retry.status,
        durationMs: first.durationMs + retry.durationMs, attempts: [firstSpend, retrySpend] };
    } else {
      spend = { ...firstSpend, retryDenied: 'cap-or-ledger' };
    }
  }
  const made = await composeCleanPlate({ ground, support, atlas, matte }, plan, call.reply, spend);
  if (call.reply?.ok && !made.draft) leaves?.unusable();
  return made;
}

type CleanPlateInput = Parameters<typeof tryCleanPlate>[1];

/** Registers, finishes and audits one returned plate. Shared by the synchronous call and the batch result. */
export async function composeCleanPlate({ ground, support, atlas, matte }: CleanPlateInput, plan: CleanPlatePlan,
  reply: { readonly ok: boolean; readonly mimeType?: 'image/jpeg' | 'image/png'; readonly imageBase64?: string } | undefined,
  spend: unknown): Promise<Attempt> {
  const { native, working } = ground;
  const plate = plateFacts(plan);
  if (!reply?.ok || !reply.mimeType || !reply.imageBase64) return { reason: 'clean-plate-provider-refused', evidence: spend, plate };
  try {
    const returned = await decodePilotCandidateImage(Buffer.from(reply.imageBase64, 'base64'), reply.mimeType);
    const registered = registerCleanPlate(native, plan, returned);
    const result = await finishCleanPlate({ native, working, draft: registered.draft, matte, ink: support.ink,
      nativePermission: atlas.limit, workingPermission: atlas.work, footprint: support.footprint,
      nativeProtected: support.protectedPixels, workingProtected: atlas.workProtected });
    return guardProductPrint({ draft: result.native, plate,
      accepted: result.metrics.shopReady.preview.final.shopReady && result.metrics.shopReady.native.final.shopReady,
      evidence: { spend, registration: registered.registration, drift: registered.drift, finish: result.metrics } },
    catalogueThroughInkPrint(native, support, atlas.limit));
  } catch {
    return { reason: 'clean-plate-render-refused', evidence: spend, plate };
  }
}

export async function removeCatalogueClassCascade(input: string, output: string, census: string, artwork: string,
  image: string, spendCap?: string, options: { readonly paidBatch?: boolean; readonly batchRunner?: BatchJobRunner; readonly batchWaitMs?: number;
    readonly cleanPlateRoute?: CleanPlateRouteChoice;
    /** With the quality choice on: every crop leaves through it. */
    readonly door?: (out: string) => Promise<CropDoor & { close(): Promise<void> }>; readonly quality?: RunQuality['record'] } = {}) {
  const route = options.cleanPlateRoute ?? 'auto';
  const cap = spendCap === undefined ? undefined : cleanPlateSpendCap(spendCap);
  // A batch job leaves whole, so nothing could be asked before each photo.
  if (options.paidBatch && options.door) throw new Error(QUALITY_REFUSED.batch);
  if (options.paidBatch && cap === undefined) throw new Error('--paid-batch needs paid clean plates: remove --no-paid.');
  const [root, out, labels] = await Promise.all([developmentPath(input), developmentPath(output, true), developmentPath(census)]);
  const door = cap === undefined ? undefined : await options.door?.(out);
  const args = ['--input', root, '--out', out, '--class-cascade'];
  await cohortMaskPython(['prepare', ...args, '--census', labels, '--artworks', artwork]);
  const { rows, cohorts } = await readJson<Plan>(join(out, 'mask-plan.json'));
  const cases: Record<string, Decision> = {};
  const eligibility = new Map<string, { row: MaskRow; ink: CohortInk; feasibility: PatchFeasibility }>();
  const feasibilityCounts = { reached: 0, classP: 0, classE: 0, classH: 0 };
  // Finish classification before building the donor bank. Retain only receipts between passes
  // so the number of native rasters held in memory does not grow with the catalogue.
  for (const row of rows) {
    if (!row.labelled) continue;
    const id = caseId(row);
    const model = row.cohort && cohorts[row.cohort];
    if ((row.reason && row.reason !== 'empty-cohort-support') || !model || !row.maskSha256 || !row.inkEvidenceSha256) {
      cases[id] = { status: 'review', selected: null, reason: row.reason ?? 'no-registered-artwork', attempts: {} };
      continue;
    }
    const ink = { rgb: model.inkRgb, opacity: model.opacity };
    const removal = await loadRemoval(out, row, ink);
    const feasibility = await classifyCatalogueRemoval(removal, row.inkEvidenceSha256);
    countPatchFeasibility(feasibilityCounts, feasibility);
    if (feasibility.feasibilityClass === 'needs-clean-source') {
      cases[id] = { status: 'needs-clean-source', selected: null, reason: feasibility.reasonCode, feasibility, attempts: {} };
    } else if (!row.reason && removal.matte.reliable) {
      eligibility.set(id, { row, ink, feasibility });
    } else {
      cases[id] = { status: 'review', selected: null, reason: row.reason ?? 'no-grounded-artwork', feasibility, attempts: {} };
    }
  }

  const siblings = new Map<string, SiblingRow>();
  if (eligibility.size && rows.some(row => !row.labelled)) {
    await saveJson(join(out, 'cascade-eligible.json'), [...eligibility.keys()]);
    await cohortMaskPython(['siblings', ...args]);
    const receipt = await readJson<{ rows: SiblingRow[] }>(join(out, 'siblings', 'sibling-fill.json'));
    for (const sibling of receipt.rows) siblings.set(sibling.id, sibling);
  }

  let sandbox: ReturnType<typeof startCatalogueWorker> | undefined;
  let ledger: SpendLedger | undefined;
  // Ctrl-C or SIGTERM: forward to the batch child (which cancels the job) and let dispatch write its interrupted rows.
  // Before dispatch there is nothing in flight, so exit at once.
  const interrupt = new AbortController();
  let dispatching = false;
  const onSignal = () => { interrupt.abort(); if (!dispatching) process.exit(130); };
  if (options.paidBatch) for (const name of ['SIGINT', 'SIGTERM'] as const) process.on(name, onSignal);
  // Opt-in batch: the paid stage only queues a request; results are composed after the loop. Never reached by default.
  const batch = options.paidBatch && cap !== undefined
    ? new PaidBatch({ capMicros: cap, directory: out, runner: options.batchRunner ?? createAiKeysBatchRunner(),
      signal: interrupt.signal, ...(options.batchWaitMs === undefined ? {} : { maxWaitMs: options.batchWaitMs }) }) : undefined;
  const queued = new Set<string>();
  const quoteOf = new Map<string, number>();
  // The route each queued plate was planned with: its reply is registered on that route's own crop, never re-decided.
  const routeOf = new Map<string, CleanPlateRoute>();
  try {
    for (const [id, { row, ink, feasibility }] of eligibility) {
      const removal = await loadRemoval(out, row, ink);
      const { directory, ground, support } = removal;
      let localEvidenceUnavailable = false;
      const print = catalogueThroughInkPrint(ground.native, support, removal.atlas.limit);
      const local = async (): Promise<Attempt> => {
        sandbox ??= startCatalogueWorker(await resolveLocalRemovalWorker(image));
        const { result, stats } = await runCatalogueRemoval(row.case!, directory, sandbox.worker, ground, support, undefined, {
          railExtrusion: true, ghostSuppression: true, toneHarmonisation: true, shopReadyReview: support,
        });
        sandbox.assertHealthy();
        localEvidenceUnavailable = [stats.shopReady?.preview.unavailable, stats.shopReady?.native.unavailable]
          .includes('local-evidence-unavailable');
        return { draft: stats.shopReady?.native.final.gates.scopeAndAlpha && stats.shopReady.preview.final.gates.scopeAndAlpha
          ? result : undefined,
          accepted: stats.hardChecks && stats.shopReady?.preview.final.shopReady && stats.shopReady.native.final.shopReady,
          reason: stats.refusal, evidence: stats };
      };
      const paid = async (): Promise<Attempt> => {
        if (localEvidenceUnavailable) return { reason: 'local-evidence-unavailable' };
        if (batch) {
          const plan = prepareCleanPlate(ground.native, removal.atlas.limit, { ...support, route });
          if (!plan) return { reason: 'no-admitted-clean-plate-crop' };
          if (!batch.enqueue(id, plan.payload, plan.quote)) return { reason: 'clean-plate-reservation-denied' };
          routeOf.set(id, plan.route);
          queued.add(id);
          quoteOf.set(id, plan.quote);
          return { reason: 'clean-plate-batch-pending' };
        }
        return tryCleanPlate(id, removal,
          async () => ledger ??= await openCleanPlateLedger(await developmentPath(join(out, 'spend-ledger.jsonl'), true), cap!), route,
          door?.photo({ name: row.path, path: join(root, row.path), sha256: row.sha }));
      };
      const { decision, draft } = await routeCatalogueRemoval(feasibility, {
        sibling: async () => guardProductPrint(await reviewSibling(out, row, siblings.get(id), removal), print),
        local: async () => guardProductPrint(await local(), print),
        paid: cap === undefined ? undefined : paid,
      });
      let candidateSha256: string | undefined;
      if (draft) {
        const bytes = encodePngBytes(draft);
        await writeFile(await developmentPath(join(directory, decision.selected ? 'accepted.png' : 'review.png'), true),
          bytes, { flag: 'wx' });
        candidateSha256 = cleanPlateDigest(bytes);
      }
      cases[id] = { ...decision, candidateSha256 };
    }
    if (batch && queued.size) {
      dispatching = true;
      const first = await batch.dispatch();
      // Same one-retry-on-empty-reply rule as the synchronous path, as a second batch inside the same cap.
      const retried = new Map<string, PaidBatchOutcome>();
      if (!batch.stopped) {
        for (const [id, { row, ink }] of eligibility) {
          const outcome = first.get(id);
          if (!queued.has(id) || !outcome?.reply || outcome.fallback || !isRetryableCleanPlateEmptyReply(outcome.reply, quoteOf.get(id)!)) continue;
          const removal = await loadRemoval(out, row, ink);
          const plan = planForRoute(removal, routeOf.get(id));
          if (plan) batch.enqueue(id, plan.payload, plan.quote);
        }
        for (const [id, outcome] of await batch.dispatch()) retried.set(id, outcome);
      }
      dispatching = false;
      const spendOf = (o: { micros: number; status: string; batchRateMicros?: number; jobName?: string; latencyMs?: number }) =>
        ({ micros: o.micros, status: o.status, batchRateMicros: o.batchRateMicros, jobName: o.jobName, latencyMs: o.latencyMs });
      for (const [id, { row, ink }] of eligibility) {
        const firstOutcome = first.get(id);
        if (!queued.has(id) || !firstOutcome) continue;
        const retry = retried.get(id);
        const outcome = retry ?? firstOutcome;
        const spendEvidence = retry ? { ...spendOf(retry), micros: firstOutcome.micros + retry.micros,
          attempts: [spendOf(firstOutcome), spendOf(retry)] } : spendOf(firstOutcome);
        cases[id] = await applyBatchOutcome(out, row, ink, cases[id]!, outcome, spendEvidence, routeOf.get(id));
      }
    }
  } finally {
    for (const name of ['SIGINT', 'SIGTERM'] as const) process.off(name, onSignal);
    try {
      await sandbox?.close();
    } finally {
      try { await ledger?.close(); } finally { await door?.close(); }
    }
  }
  const spent = batch?.snapshot() ?? ledger?.snapshot() ?? { capMicros: cap ?? 0, settledMicros: 0, openReservedMicros: 0, attempted: 0, stopped: false };
  // A call that never left was held and given back; under the choice only what left counts.
  const spend = door ? { ...spent, attempted: spent.attempted - door.refusals.filter(reason => reason === 'missing-gemini-key').length } : spent;
  const maxPackedCharacters = sandbox?.maxPackedCharacters() ?? 0;
  const quality = options.quality && (door ? cropRecord(options.quality, door, spend, Object.values(cases).filter(row => row.reason === 'clean-plate-reservation-denied').length) : options.quality);
  await saveJson(join(out, 'cascade-routing.json'), { cases, feasibilityCounts, maxPackedCharacters, spend, providerRequests: spend.attempted,
    ...(batch ? { paidBatch: batch.job } : {}), ...(quality ? { quality } : {}) });
  const totals = JSON.parse(await cohortMaskPython(['publish', ...args])) as { held: number; needsCleanSource: number };
  await writeCascadeTriage(root, out, spend);
  return { ...totals, ...(quality ? { quality } : {}), feasibilityCounts, maxPackedCharacters, providerRequests: spend.attempted, spend,
    ...(batch?.job.jobName && batch.job.state !== 'succeeded' ? { pendingBatchJob: batch.job.jobName } : {}) };
}

/**
 * The plan a queued plate was sent with. Planning is deterministic, so replanning on the recorded route gives the same
 * crop; a plate whose route cannot be reproduced (the planner now chooses differently) has no plan and is not composed.
 */
function planForRoute(removal: Pick<Removal, 'ground' | 'atlas' | 'support'>, route: CleanPlateRoute | undefined,
  reservedQuote?: number): CleanPlatePlan | undefined {
  const { native } = removal.ground;
  const plan = prepareCleanPlate(native, removal.atlas.limit, removal.support);
  if (!route) {
    // The saved request is gone (a deleted or unreadable batch file). The ledger still holds what was reserved, and the
    // two routes quote differently, so the route whose quote equals the reservation is the one that was sent.
    if (reservedQuote === undefined) return undefined;
    if (plan?.quote === reservedQuote) return plan;
    const envelope = prepareCleanPlate(native, removal.atlas.limit, { ...removal.support, route: 'envelope' });
    return envelope?.quote === reservedQuote ? envelope : undefined;
  }
  if (plan?.route === route) return plan;
  // Sent as an envelope where today's planner would choose the hard mask (a batch from before it existed, or a forced run).
  return route === 'envelope' ? prepareCleanPlate(native, removal.atlas.limit, { ...removal.support, route }) : undefined;
}

/**
 * The route of each request in one submitted batch file, read from what was actually sent: a hard-mask request carries
 * the tagged base and mask (`imageMetadata`), an envelope request does not. Batches submitted before the hard mask
 * existed are therefore collected as envelopes.
 */
async function savedBatchRoutes(out: string, round: number): Promise<Map<string, CleanPlateRoute>> {
  const routes = new Map<string, CleanPlateRoute>();
  const text = await readFile(join(out, round === 1 ? 'batch-requests.jsonl' : `batch-requests-${String(round)}.jsonl`), 'utf8').catch(() => '');
  for (const line of text.split('\n')) {
    const key = /^\{"key":"(v2-catalogue-mask-\d{4})",/u.exec(line)?.[1];
    if (key) routes.set(key, line.includes('"imageMetadata"') ? 'hard-mask' : 'envelope');
  }
  return routes;
}

/** Folds one settled batch outcome into its case, through the same composition path as a synchronous plate. */
async function applyBatchOutcome(out: string, row: MaskRow, ink: CohortInk, held: Decision, outcome: PaidBatchOutcome,
  spendEvidence: unknown, route: CleanPlateRoute | undefined, reservedQuote?: number): Promise<Decision> {
  let attempt: Attempt;
  if (outcome.fallback || !outcome.reply) {
    // The on-device result stands. Never a synchronous paid call.
    attempt = { reason: outcome.fallback ?? 'clean-plate-batch-failed', evidence: spendEvidence };
  } else {
    const removal = await loadRemoval(out, row, ink);
    const plan = planForRoute(removal, route, reservedQuote);
    attempt = plan ? await composeCleanPlate(removal, plan, outcome.reply, spendEvidence)
      : { reason: 'no-admitted-clean-plate-crop', evidence: spendEvidence };
  }
  const { draft, ...recorded } = attempt;
  const attempts = { ...held.attempts, 'clean-plate': recorded };
  const directory = join(out, 'cases', caseId(row));
  if (recorded.accepted && draft) {
    const bytes = encodePngBytes(draft);
    await writeFile(await developmentPath(join(directory, 'accepted.png'), true), bytes, { flag: 'wx' });
    return { status: 'completed', selected: 'clean-plate', feasibility: held.feasibility, attempts, candidateSha256: cleanPlateDigest(bytes) };
  }
  if (draft) {
    // As the synchronous router does, a rejected plate draft replaces the on-device one for review.
    const bytes = encodePngBytes(draft);
    await writeFile(await developmentPath(join(directory, 'review.png'), true), bytes);
    return { ...held, reason: recorded.reason ?? 'shop-ready-review', attempts, candidateSha256: cleanPlateDigest(bytes) };
  }
  return { ...held, reason: recorded.reason ?? 'shop-ready-review', attempts };
}

/**
 * Polls pending batch jobs once, settles and composes the finished ones like the normal path, leaves the rest pending,
 * and republishes (the previous images and report are renamed aside, never deleted).
 */
export async function collectCatalogueBatch(input: string, output: string, selector: string,
  options: { readonly batchRunner?: BatchJobRunner } = {}) {
  const [root, out] = await Promise.all([developmentPath(input), developmentPath(output)]);
  const runner = options.batchRunner ?? createAiKeysBatchRunner();
  const { rows, cohorts } = await readJson<Plan>(join(out, 'mask-plan.json'));
  const routing = await readJson<Record<string, unknown> & { cases: Record<string, Decision> }>(join(out, 'cascade-routing.json'));
  const jobs = (await pendingBatchJobs(out)).filter(job => selector === 'all-pending' || job.jobName === selector);
  if (!jobs.length) return { collected: 0, stillPending: 0, note: 'No pending batch job matched ' + selector };
  const byCase = new Map(rows.filter(row => row.labelled && row.case?.id).map(row => [row.case!.id, row]));
  let collected = 0;
  for (const job of jobs) {
    const routes = await savedBatchRoutes(out, job.round);
    const quotes = new Map(job.items.map(item => [item.id, item.quote]));
    const payloads = new Map<string, Parameters<PaidBatch['enqueue']>[1]>();
    const payloadOf = async (id: string) => {
      if (!payloads.has(id)) {
        const row = byCase.get(id), model = row?.cohort && cohorts[row.cohort];
        if (row && model) {
          const removal = await loadRemoval(out, row, { rgb: model.inkRgb, opacity: model.opacity });
          const plan = planForRoute(removal, routes.get(id), quotes.get(id));
          if (plan) payloads.set(id, plan.payload);
        }
      }
      return payloads.get(id);
    };
    const { outcomes } = await collectBatchJob({ directory: out, job, runner, payloadOf });
    for (const [id, outcome] of outcomes) {
      const row = byCase.get(id), model = row?.cohort && cohorts[row.cohort], held = routing.cases[id];
      if (!row || !model || !held) continue;
      const evidence = { micros: outcome.micros, status: outcome.status, batchRateMicros: outcome.batchRateMicros,
        jobName: outcome.jobName, latencyMs: outcome.latencyMs };
      routing.cases[id] = await applyBatchOutcome(out, row, { rgb: model.inkRgb, opacity: model.opacity }, held, outcome, evidence, routes.get(id), quotes.get(id));
      collected++;
    }
  }
  const stillPending = (await pendingBatchJobs(out)).reduce((sum, job) => sum + job.items.length, 0);
  if (!collected) return { collected, stillPending };
  const ledgerSpend = await batchLedgerSpend(out);
  const previous = routing.spend as { capMicros: number; attempted: number } | undefined;
  routing.spend = { capMicros: previous?.capMicros ?? 0, ...ledgerSpend, attempted: previous?.attempted ?? 0, stopped: true };
  const stamp = String(Date.now());
  await writeFile(join(out, 'cascade-routing.json'), JSON.stringify(routing) + '\n');
  await rename(join(out, 'images'), join(out, `images.superseded-${stamp}`));
  // Publication writes into images/ and refuses a missing folder, so the emptied place gets a new one.
  await mkdir(join(out, 'images'));
  await rename(join(out, 'cohort-removal.json'), join(out, `cohort-removal.superseded-${stamp}.json`));
  const args = ['--input', root, '--out', out, '--class-cascade'];
  const totals = JSON.parse(await cohortMaskPython(['publish', ...args])) as { held: number; needsCleanSource: number };
  await writeCascadeTriage(root, out, routing.spend as ReturnType<SpendLedger['snapshot']>);
  return { ...totals, collected, stillPending, spend: routing.spend };
}

async function writeCascadeTriage(root: string, out: string, spend: ReturnType<SpendLedger['snapshot']>) {
  const { rows } = await readJson<{ rows: (MaskRow & { routing: Decision | null; output: string })[] }>(join(out, 'cohort-removal.json'));
  const triage = rows.filter(row => row.routing).map((row): TriagePhoto => {
    const decision = row.routing!;
    const before = join(root, row.path);
    const [left, top, right, bottom] = row.case!.seedBox;
    const width = Math.min(192, right - left), height = Math.min(144, bottom - top);
    const box = { x: Math.floor((left + right - width) / 2), y: Math.floor((top + bottom - height) / 2), width, height };
    const after = decision.selected ? join(out, row.output) : decision.candidateSha256
      ? join(out, 'cases', caseId(row), 'review.png') : undefined;
    const copy = CATALOGUE_REMOVAL_COPY;
    const reason = decision.reason && (Object.hasOwn(copy.reason, decision.reason) ? copy.reason[decision.reason]! : copy.review);
    return {
      photo: row.path, listingId: row.productHandles?.[0], before, after, status: decision.status,
      stage: CATALOGUE_REMOVAL_COPY.stage,
      action: CATALOGUE_REMOVAL_COPY.action[decision.status],
      reasons: reason ? [reason] : [],
      severity: [],
      occlusionCrop: decision.status === 'needs-clean-source' ? { path: before, sha256: row.sha, box } : undefined,
    };
  });
  await writeBatchTriage(out, CATALOGUE_REMOVAL_COPY.title, triage,
    { providerRequests: spend.attempted, providerSpend: spend.settledMicros / 1_000_000 });
}
