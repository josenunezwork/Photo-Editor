import { execFileSync } from 'node:child_process';
import { mkdir, readFile, realpath, rmdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { classifyPatchFeasibility, countPatchFeasibility, type PatchFeasibility } from '@/lib/automation/generalImage/feasibilityClassifier';
import { resolveGroundedMark } from '@/lib/automation/generalImage/matteExpr';
import { extractColorProfileFromBytes } from '@/lib/image/colorProfile';
import { CLEAN_PLATE, QUALITY_CHOICE_ON } from '@/lib/run/quality/choice';
import { readImageRgba } from '../engine-eval/imageIo';
import {
  buildGeminiInteractionsRequestBody, createPathGuard, parseGeminiPilotResponse,
} from '../engine-eval/imggenCoreFlowPilot';
import { decodePilotCandidateImage } from '../engine-eval/imggenPilotRegistration';
import { removalMaskAtlas } from '../engine-eval/removalMaskAtlas';
import { resolveRehearsalRemoval } from '../engine-eval/rehearseStructuredRemoval';
import { chooseQuality } from '../quality/choose';
import { cropLines, endedCropRecord, openRunCropDoor } from '../quality/cropDoor';
import type { PaidRefusal } from '../quality/paidDoor';
import { groundCatalogueRemoval, unpackCohortSupport } from './cohortMaskEngine';
import type { CatalogueMaskCase } from './cohortMaskIO';
import { finishCleanPlate, prepareCleanPlate, registerCleanPlate } from './generatedCleanPlate';
import { cleanPlateSpendCap, openCleanPlateLedger } from './generatedCleanPlateSpend';
import {
  cleanPlateDigest as digest, cleanPlateReviewHtml, encodeCleanPlateReviewPng, keepCleanPlateFiles, writeCleanPlateCrops,
} from './generatedCleanPlateReview';

type BankRow = CatalogueMaskCase & { path: string; sha: string; artwork: string };
type ReviewCase = {
  id: string; artwork: string; sourceSha256: string; nativeSize: [number, number]; boxCoordinates: number[][];
  shopReady?: boolean;
};
type LocalCase = {
  id: string; sourceSha256: string; sourcePngSha256: string; maskSha256: string;
  after: { png: string };
};
type OutRow = {
  id: string; outcome: 'rendered' | 'provider-refused' | 'render-refused' | 'needs-clean-source' | 'kept-here'; inputSha256: string;
  permissionSha256: string; nativeSha256?: string; chargedMicros: number;
  bound: string; durationMs: number;
  shopReady?: boolean;
};

/** Refusals that are about one photo; any other ends the run, as a refused hold always did. */
const ONE_PHOTO: ReadonlySet<PaidRefusal | undefined> = new Set(['person-or-unsure', 'people-check-failed', 'source-changed', 'sent-before', 'no-clear-answer-before'] as const);
const CASE_ID = /^v2-catalogue-mask-\d{4}$/u;
const SHEET_NAMES = { pilot: 'pilot', continue: 'continuation' } as const;
const guard = createPathGuard();
const checked = async (path: string) => {
  const absolute = resolve(path);
  if (await guard.resolveDevPath(path) !== absolute) throw new Error('Clean plate paths must be canonical.');
  return absolute;
};
const checkedOutput = async (path: string) => {
  const absolute = resolve(path);
  if (await guard.resolveDevPath(path, true) !== absolute) throw new Error('Clean plate outputs must be canonical.');
  return absolute;
};
const readJson = async <T>(path: string): Promise<T> => JSON.parse(await readFile(await checked(path), 'utf8')) as T;
const saveJson = (path: string, value: unknown) => writeFile(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });

function redInk(rgb: readonly number[], opacity: number) {
  if (rgb.length !== 3 || !rgb.every(value => Number.isFinite(value) && value >= 0 && value <= 255)
    || rgb[0]! <= Math.max(rgb[1]!, rgb[2]!) || !(opacity > 0 && opacity <= 1)) {
    throw new Error('Clean plates require a registered red artwork ink model.');
  }
}

function nativeBoxes(boxes: readonly number[][], width: number, height: number) {
  if (boxes.length !== 6 || boxes.some(box => box.length !== 4 || !box.every(Number.isSafeInteger)
    || box[0]! < 0 || box[1]! < 0 || box[2]! > width || box[3]! > height
    || box[2]! - box[0]! !== 164 || box[3]! - box[1]! !== 116)) {
    throw new Error('Clean-plate review requires six original native crop boxes.');
  }
  return boxes.map(([x, y]) => ({ x: x!, y: y!, width: 164, height: 116 }));
}

async function loadReview(input: string, batch: string, local: string, reviewSet?: string) {
  const [photos, bank, pairs] = await Promise.all([checked(input), checked(batch), checked(local)]);
  if (!photos.endsWith(`${sep}catalogue-full${sep}mailboxes`)) throw new Error('Use the named development mailbox catalogue.');
  const [{ review }, { rows: maskRows, cohorts }, { rows: localRows }, { rows: priorMasks }] = await Promise.all([
    readJson<{ review: ReviewCase[] }>(reviewSet ?? join(import.meta.dirname, 'proof/cohortMaskNativeReview.json')),
    readJson<{ rows: BankRow[]; cohorts: Record<string, { inkRgb: [number, number, number]; opacity: number }> }>(join(bank, 'mask-plan.json')),
    readJson<{ rows: LocalCase[] }>(join(pairs, 'replay.json')),
    readJson<{ rows: { id: string; maskSha256: string; sourceSha256: string;
      counts?: { 'donor-pixels'?: number; 'fallback-pixels'?: number } }[] }>(join(import.meta.dirname, 'proof/siblingPatchResults.json')),
  ]);
  const byId = new Map(maskRows.filter(row => row.case).map(row => [row.case!.id, row]));
  const controls = new Map(localRows.map(row => [row.id, row]));
  const masks = new Map(priorMasks.map(row => [row.id, row]));
  if (new Set(review.map(row => row.id)).size !== review.length || (reviewSet
    ? review.length < 8 || review.length > masks.size || review.some(row => row.shopReady !== false)
    : review.length !== 48)) {
    throw new Error('Select unique registered photos that failed local review, with at least eight for the pilot.');
  }
  const cases = review.map(row => {
    const bankRow = byId.get(row.id), control = controls.get(row.id), mask = masks.get(row.id);
    if (!CASE_ID.test(row.id) || !bankRow?.case || bankRow.reason || !bankRow.cohort || bankRow.path !== row.sourceSha256 + '.jpg'
      || bankRow.artwork !== row.artwork || bankRow.sha !== row.sourceSha256 || control?.sourceSha256 !== row.sourceSha256
      || mask?.sourceSha256 !== row.sourceSha256 || control.maskSha256 !== mask.maskSha256) {
      throw new Error('The catalogue, mask and local comparison must match the fixed review receipts.');
    }
    const model = cohorts[bankRow.cohort];
    if (!model) throw new Error('Missing registered red artwork ink model.');
    redInk(model.inkRgb, model.opacity);
    const boxes = nativeBoxes(row.boxCoordinates, ...row.nativeSize);
    return { row, bankRow, control, mask, boxes, ink: { rgb: model.inkRgb, opacity: model.opacity } };
  });
  // The fixed protocol has two groups of 24. Preserve both groups in the pilot.
  const pilot = reviewSet ? cases.slice(0, 8) : [...cases.slice(0, 4), ...cases.slice(24, 28)];
  const pilotIds = new Set(pilot.map(item => item.row.id));
  const reference = digest(Buffer.from(JSON.stringify(cases)));
  const load = async ({ row, bankRow, control, mask, ink, boxes }: typeof cases[number]) => {
    const directory = await checked(join(bank, 'cases', row.id));
    const [original, source, maskFile, localFile] = await Promise.all([
      checked(join(photos, bankRow.path)), checked(join(directory, 'source.png')),
      checked(join(directory, 'cohort-mask.png')), checked(join(pairs, row.id, 'after.png')),
    ]);
    const originalBytes = await readFile(original);
    if (digest(originalBytes) !== row.sourceSha256 || digest(await readFile(source)) !== control.sourcePngSha256) {
      throw new Error('Saved catalogue source differs from the comparison receipt.');
    }
    const profile = extractColorProfileFromBytes(originalBytes).data;
    const [ground, packedMask, prior] = await Promise.all([
      groundCatalogueRemoval(bankRow.case!, directory, source), readImageRgba(maskFile, mask.maskSha256),
      readImageRgba(localFile, control.after.png),
    ]);
    const { native, working, scene, near } = ground;
    if ([native, packedMask, prior].some(r => r.width !== row.nativeSize[0] || r.height !== row.nativeSize[1])) {
      throw new Error('The clean plate must use the fixed native source dimensions.');
    }
    const support = unpackCohortSupport(packedMask);
    const atlas = removalMaskAtlas(scene.toPartAtlas(), 'planted-mark', native, working, support.mask, support.protectedPixels);
    const { matte } = resolveRehearsalRemoval(atlas.atlas, near, working === native ? 'none' : 'preserve-hf', true);
    const core = matte.reliable ? resolveGroundedMark({ part: 'planted-mark' }, atlas.atlas, 'working', matte.roi) : null;
    // The bound replay proves a donor for this scope only when no permitted pixels relied on fallback.
    const hasRegisteredSiblingDonor = (mask.counts?.['donor-pixels'] ?? 0) > 0 && mask.counts?.['fallback-pixels'] === 0;
    const start = performance.now();
    const feasibility = classifyPatchFeasibility({
      sourceLongest: Math.max(native.width, native.height),
      ...(matte.reliable ? { patch: {
        source: working, roi: matte.roi, matte: matte.alpha, core: core ?? undefined, sceneModel: scene, ink, hasRegisteredSiblingDonor,
      } } : {}),
    });
    const classifierMs = performance.now() - start;
    const held = feasibility.feasibilityClass === 'needs-clean-source';
    // The review pilot keeps the earlier request: the move to the hard-mask crop covers the class cascade only.
    const prepared = !held && matte.reliable ? prepareCleanPlate(native, atlas.limit, { ...support, route: 'envelope' }) : null;
    if (!prepared && !held) throw new Error(`No admitted crop for ${row.id}.`);
    const summary = { source: row.sourceSha256, mask: mask.maskSha256, local: control.after.png, reviewBoxes: boxes,
      ...(prepared ? { roi: prepared.roi, carrier: [prepared.payload.carrierWidth, prepared.payload.carrierHeight],
        quoteMicros: prepared.quote, requestBytes: Buffer.byteLength(buildGeminiInteractionsRequestBody(prepared.payload)) }
        : { roi: matte.roi }),
      prepSeconds: (performance.now() - start) / 1000, feasibility, classifierMs };
    return {
      prepared, permission: prepared?.mask ?? atlas.limit, native, prior, boxes, profile, summary,
      async restore(candidate: Raster) {
        if (!prepared) throw new Error('Held clean plates have no generated candidate.');
        const first = registerCleanPlate(native, prepared, candidate);
        const result = await finishCleanPlate({ native, working, draft: first.draft, matte, ink, footprint: support.footprint,
          nativePermission: atlas.limit, workingPermission: atlas.work,
          nativeProtected: support.protectedPixels, workingProtected: atlas.workProtected });
        return { ...result, registration: first.registration, drift: first.drift };
      },
    };
  };
  return { reference, cases, pilot, rest: cases.filter(item => !pilotIds.has(item.row.id)), load };
}

export async function assertPilotReview(outRows: readonly OutRow[], reviewed: unknown, expectedIds: readonly string[]) {
  if (!Array.isArray(reviewed) || reviewed.length !== 8 || outRows.length !== 8 || expectedIds.length !== 8) {
    throw new Error('Review all eight whole images and native crop sheets before continuing.');
  }
  const expected = new Set(expectedIds);
  const rendered = new Map(outRows.map(row => [row.id, row.nativeSha256 ?? null]));
  let accepted = 0;
  for (const row of reviewed) {
    if (!row || !expected.delete(row.id) || !rendered.has(row.id) || row.sha256 !== rendered.get(row.id)
      || typeof row.shopReady !== 'boolean' || typeof row.note !== 'string' || !row.note.trim()
      || row.shopReady && !row.sha256) throw new Error('Pilot review disagrees with the retained candidate.');
    accepted += Number(row.shopReady);
  }
  if (accepted < 2) throw new Error('Fewer than two of eight candidates were shop-ready at native size.');
}

async function continueAfterReview(out: string, revision: string, reference: string, expectedIds: readonly string[], reviewPath: string) {
  const receipt = await readJson<{ revision: string; reference: string; rows: OutRow[] }>(join(out, 'pilot.json'));
  if (receipt.revision !== revision || receipt.reference !== reference) {
    throw new Error('The continuation uses a different revision, catalogue or evidence.');
  }
  await assertPilotReview(receipt.rows, await readJson<unknown>(reviewPath), expectedIds);
  for (const row of receipt.rows) if (row.nativeSha256) {
    await readImageRgba(await checked(join(out, 'cases', row.id, 'native.png')), row.nativeSha256);
  }
}

/** Holds the row without even entering the reservation ledger's generate method. */
export async function dispatchFeasibleCleanPlate<T>(feasibility: PatchFeasibility, generate: () => Promise<T>) {
  if (feasibility.feasibilityClass === 'needs-clean-source') return { kind: 'needs-clean-source' as const };
  return { kind: 'admitted' as const, call: await generate() };
}

export async function runGeneratedCleanPlate(argv: readonly string[]) {
  const { values } = parseArgs({ args: [...argv], options: {
    'generated-clean-plate': { type: 'string' }, 'spend-cap': { type: 'string' }, input: { type: 'string' },
    batch: { type: 'string' }, 'local-replay': { type: 'string' }, out: { type: 'string' },
    review: { type: 'string' }, 'review-set': { type: 'string' }, case: { type: 'string' },
  } });
  const mode = values['generated-clean-plate'];
  if (mode !== 'preflight' && mode !== 'pilot' && mode !== 'continue' && mode !== 'keep') throw new Error('Unknown clean-plate mode.');
  const paid = mode === 'pilot' || mode === 'continue';
  const cap = paid ? cleanPlateSpendCap(values['spend-cap']) : undefined;
  if (!paid && values['spend-cap'] !== undefined) throw new Error('Only paid clean-plate modes take --spend-cap.');
  if (!values.out) throw new Error('Clean plates require --out.');
  const worktree = await realpath(process.cwd());
  const outputRoot = join(worktree, '.tmp', 'ig-red');
  const rel = relative(outputRoot, resolve(values.out));
  if (!rel || rel.startsWith('..') || isAbsolute(rel) || rel.includes(sep)) throw new Error('Choose a direct child of this worktree’s .tmp/ig-red.');
  await mkdir(join(worktree, '.tmp'), { recursive: true });
  await mkdir(await checkedOutput(outputRoot), { recursive: true });
  const out = await checkedOutput(values.out);
  if (mode === 'keep') {
    if (values.input || values.batch || values['local-replay'] || values.review || values['review-set']
      || !values.case || !CASE_ID.test(values.case)) {
      throw new Error('Keep requires --case and the existing clean-plate run --out.');
    }
    const folder = await checked(join(out, 'cases', values.case));
    const row = await readJson<OutRow>(join(folder, 'result.json'));
    if (row.id !== values.case || !row.nativeSha256 || row.outcome !== 'rendered') throw new Error('No rendered clean plate to keep.');
    await keepCleanPlateFiles({
      input: await checked(join(folder, 'input.png')), permission: await checked(join(folder, 'permission.bin')),
      draft: await checked(join(folder, 'native.png')), output: await checkedOutput(join(folder, 'kept.png')),
    }, { ...row, nativeSha256: row.nativeSha256 });
    return { kept: row.id, sha256: row.nativeSha256, providerRequests: 0 };
  }
  if (!values.input || !values.batch || !values['local-replay'] || values.case || (mode === 'continue') !== !!values.review) {
    throw new Error('Supply --input, --batch and --local-replay. Continuation also requires the eight-case --review.');
  }
  // The typed cap counts where nobody has chosen, can lower a saved limit, and is refused where the person said no.
  const quality = QUALITY_CHOICE_ON && mode !== 'preflight' ? await chooseQuality({ input: values.input, use: CLEAN_PLATE, typed: { flag: '--spend-cap', limitMicros: cap! } }) : undefined;
  if (quality && !quality.sending) throw new Error(quality.record.line);
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const run = await loadReview(values.input, values.batch, values['local-replay'], values['review-set']);
  const feasibilityCounts = { reached: 0, classP: 0, classE: 0, classH: 0 };
  if (mode === 'preflight') {
    await mkdir(out);
    const rows = [];
    for (const item of run.cases) {
      const loaded = await run.load(item);
      countPatchFeasibility(feasibilityCounts, loaded.summary.feasibility);
      if (loaded.summary.feasibility.feasibilityClass === 'needs-clean-source') {
        rows.push({ id: item.row.id, ...loaded.summary, outcome: 'needs-clean-source' });
        continue;
      }
      const { payload } = loaded.prepared!;
      const reply = parseGeminiPilotResponse(payload, { steps: [{ type: 'model_output',
        content: [{ type: 'image', mime_type: 'image/png', data: payload.sourcePngBase64 }] }] });
      if (!reply.ok || !reply.mimeType || !reply.imageBase64) throw new Error('Offline Gemini envelope did not reach registration.');
      const started = performance.now();
      const result = await loaded.restore(await decodePilotCandidateImage(Buffer.from(reply.imageBase64, 'base64'), reply.mimeType));
      rows.push({ id: item.row.id, ...loaded.summary, registration: result.registration, drift: result.drift, metrics: result.metrics,
        returnSeconds: (performance.now() - started) / 1000 });
    }
    const receipt = { revision, reference: run.reference, providerRequests: 0, scopeAudits: rows.length - feasibilityCounts.classH,
      feasibilityCounts, guard: guard.counters, rows };
    await saveJson(join(out, 'preflight.json'), receipt);
    return { preflight: rows.length, providerRequests: 0, feasibilityCounts };
  }
  if (mode === 'pilot') {
    await mkdir(out);
    await mkdir(join(out, 'cases'));
  } else {
    await continueAfterReview(out, revision, run.reference, run.pilot.map(item => item.row.id), values.review!);
  }
  const lock = await checkedOutput(join(out, 'running'));
  await mkdir(lock);
  try {
    const label = SHEET_NAMES[mode];
    const door = quality?.sending && await openRunCropDoor(quality.sending, out);
    // Opened last: nothing may fail between here and the block that closes it.
    const ledger = await openCleanPlateLedger(await checkedOutput(join(out, 'spend-ledger.jsonl')), cap!);
    try {
      await saveJson(join(out, `${label}-started.json`), { revision, reference: run.reference, spend: ledger.snapshot() });
      const rows: OutRow[] = [];
      const selected = mode === 'pilot' ? run.pilot : run.rest;
      let endedBy: PaidRefusal | undefined;
      for (const item of selected) {
        const loaded = await run.load(item);
        const { prepared, permission, native, prior, boxes, profile } = loaded;
        const feasibility = loaded.summary.feasibility;
        countPatchFeasibility(feasibilityCounts, feasibility);
        const leaves = door?.photo({ name: item.row.id, path: join(resolve(values.input), item.bankRow.path), sha256: item.row.sourceSha256 });
        const admission = await dispatchFeasibleCleanPlate(feasibility,
          () => ledger.generate(item.row.id, prepared!.quote, prepared!.payload, undefined, leaves && { leaves }));
        const refused = admission.kind === 'admitted' && !admission.call;
        if (refused && !ONE_PHOTO.has(leaves?.why)) { endedBy = leaves?.why; break; }
        const folder = join(out, 'cases', item.row.id);
        await mkdir(folder);
        const input = await encodeCleanPlateReviewPng(native, profile);
        await writeFile(join(folder, 'input.png'), input, { flag: 'wx' });
        await writeFile(join(folder, 'local.png'), await encodeCleanPlateReviewPng(prior, profile), { flag: 'wx' });
        await writeFile(join(folder, 'permission.bin'), permission, { flag: 'wx' });
        const call = admission.kind === 'admitted' ? admission.call : null;
        const reply = call?.reply;
        let rendered: Awaited<ReturnType<typeof loaded.restore>> | undefined;
        let outcome: OutRow['outcome'] = call ? 'provider-refused' : refused ? 'kept-here' : 'needs-clean-source';
        let returned: { sha256: string; dimensions?: readonly [number, number]; renderSeconds?: number } | undefined;
        if (reply?.ok && reply.mimeType && reply.imageBase64) {
          const bytes = Buffer.from(reply.imageBase64, 'base64');
          const suffix = reply.mimeType === 'image/jpeg' ? 'jpg' : 'png';
          await writeFile(join(folder, 'provider.' + suffix), bytes, { flag: 'wx' });
          returned = { sha256: digest(bytes) };
          const started = performance.now();
          try {
            const decoded = await decodePilotCandidateImage(bytes, reply.mimeType);
            returned.dimensions = [decoded.width, decoded.height];
            rendered = await loaded.restore(decoded);
            outcome = 'rendered';
          } catch {
            outcome = 'render-refused';
            leaves?.unusable();
          }
          returned.renderSeconds = (performance.now() - started) / 1000;
        }
        let nativeSha256: string | undefined;
        if (rendered) {
          for (const [name, raster] of Object.entries(rendered.stages)) {
            await writeFile(join(folder, name + '.png'), await encodeCleanPlateReviewPng(raster, profile), { flag: 'wx' });
          }
          const candidate = await encodeCleanPlateReviewPng(rendered.native, profile);
          nativeSha256 = digest(candidate);
          await writeFile(join(folder, 'native.png'), candidate, { flag: 'wx' });
        }
        await writeCleanPlateCrops(folder, { input: native, local: prior, native: rendered?.native }, boxes, profile);
        const row = { id: item.row.id, outcome, inputSha256: digest(input), permissionSha256: digest(permission),
          nativeSha256, shopReady: rendered && rendered.metrics.shopReady.preview.final.shopReady
            && rendered.metrics.shopReady.native.final.shopReady,
          chargedMicros: call?.micros ?? 0, bound: call?.status ?? 'not-reserved', durationMs: call?.durationMs ?? 0 };
        await saveJson(join(folder, 'result.json'), { ...row, ...loaded.summary, ...(refused ? { keptHere: leaves?.why } : {}), returned, providerReason: reply?.errorReason,
          registration: rendered?.registration, drift: rendered?.drift, metrics: rendered?.metrics });
        rows.push(row);
        if (ledger.snapshot().stopped) break;
      }
      const receipt = { revision, reference: run.reference, spend: ledger.snapshot(), guard: guard.counters,
        planned: selected.length, unattempted: selected.length - rows.length, feasibilityCounts, rows,
        ...(door && quality ? { quality: endedCropRecord(quality.record, door, ledger.snapshot(), { all: selected.map(item => item.row.id), done: rows.map(row => row.id) }, endedBy) } : {}) };
      await saveJson(join(out, `${label}.json`), receipt);
      await writeFile(join(out, `${label}.html`), cleanPlateReviewHtml(rows), { flag: 'wx' });
      if ('quality' in receipt && receipt.quality) for (const line of cropLines(receipt.quality)) console.error(line);
      return { ...receipt.spend, attemptedHere: rows.filter(row => row.outcome !== 'kept-here').length - feasibilityCounts.classH,
        rendered: rows.filter(row => row.nativeSha256).length, feasibilityCounts };
    } finally {
      try { await ledger.close(); } finally { await door?.close(); }
    }
  } finally {
    await rmdir(lock);
  }
}
