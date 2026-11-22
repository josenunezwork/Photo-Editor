import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { reconcileMeasuredPreservation, type MeasuredPreservationConcern } from '@/automationRuntime/generalImage/measuredPreservationReview';
import { checkOverlayStructure } from '@/lib/automation/generalImage/overlayStructureGate';
import { inferRequestedTextBadgeColour } from '@/lib/automation/generalImage/overlayStrokeFootprint';
import { requiresOverlayTextRestoration } from '@/lib/automation/generalImage/overlayTextGuard';
import { requestContract } from '@/lib/automation/generalImage/requestContract';
import { findGeneralImageRecolorResidue } from '@/lib/automation/generalImage/recolorResidue';
import { buildBoxMaskRgba, readImageRgba } from './imageIo';
import type { EvalTaskRunRecord } from './types';

async function evaluateConcern(root: string, run: EvalTaskRunRecord): Promise<MeasuredPreservationConcern | undefined> {
  const contract = requestContract(run.prompt);
  const color = requiresOverlayTextRestoration(contract)
    ? inferRequestedTextBadgeColour([run.prompt], { isText: true, isBadge: false }) : null;
  const recolor = contract.families.includes('recolor');
  if (!color && !recolor) return undefined;
  const directory = join(root, 'runs', run.runKey);
  const [source, result] = await Promise.all([
    readImageRgba(join(directory, 'source.png')),
    readImageRgba(join(directory, 'result.png')),
  ]);
  if (source.width !== run.workingWidth || source.height !== run.workingHeight
    || result.width !== source.width || result.height !== source.height) {
    throw new Error(`Cannot reconstruct source-grid measurements for ${run.runKey}.`);
  }
  const mask = run.approvedArea === 'engine-finds-it'
    ? null : buildBoxMaskRgba(source.width, source.height, run.approvedArea.boxes).data;
  const overlay = color && checkOverlayStructure(source.data, result.data, source.width, source.height, { colour: color, inspectDetail: true }, mask);
  if (overlay && overlay.detailConcern) return overlay.detailConcern;
  const rect = recolor ? findGeneralImageRecolorResidue(source.data, result.data, source.width, source.height, mask) : null;
  return rect ? { kind: 'recolor-residue', rect } : undefined;
}

export async function replayDevReport(directory: string) {
  const root = resolve(directory);
  if (root.split('/').some(component => /^held[-_]?out$/i.test(component))) throw new Error('Provide a dev report directory.');
  const files = await readdir(join(root, 'runs'), { withFileTypes: true });
  const rows = [];
  let unjudged = 0;
  for (const file of files.filter(entry => entry.isFile() && entry.name.endsWith('.json')).sort((a, b) => a.name.localeCompare(b.name))) {
    const run = JSON.parse(await readFile(join(root, 'runs', file.name), 'utf8')) as EvalTaskRunRecord;
    if (!run.judge || run.judge.error || typeof run.judge.overallPass !== 'boolean') {
      unjudged++;
      continue;
    }
    if (file.name !== `${run.runKey}.json` || run.resultFile !== `runs/${run.runKey}/result.png`) {
      throw new Error(`Invalid judged run receipt: ${file.name}.`);
    }
    const before = run.finalPhase === 'ready';
    const selected = run.candidates.find(candidate => candidate.id === run.selectedCandidateId);
    const localMethod = run.deliveryBasis === 'local-method' && run.catalogue?.disposition === 'local';
    if (!selected && !localMethod) throw new Error(`No selected candidate in judged trial ${run.runKey}.`);
    const historical = selected && [...run.plannerTurns].reverse().find(turn => turn.role === 'critic' && turn.proposalKind === 'critique'
      && (turn.reviewedCandidateIds === undefined || turn.reviewedCandidateIds.includes(selected.id))
      && turn.summary === selected.reviewSummary);
    // The older runs call an enlargement ready even when the current local path reports requested sharpness as unverified.
    const currentSharpnessPolicy = before && run.category === 'upscale' && selected?.review === 'unreviewed' && /\bsharp(?:en)?\b/i.test(run.prompt);
    const concern = localMethod ? undefined : await evaluateConcern(root, run);
    const originalVerdict = historical?.verdict;
    const replayed = historical && (originalVerdict === 'accept' || originalVerdict === 'revise' || originalVerdict === 'reject')
      ? reconcileMeasuredPreservation({
        kind: 'critique', verdict: originalVerdict, summary: historical.summary ?? '',
        issues: historical.issues, preservationChecks: historical.preservationChecks,
        metRequirementIds: historical.metRequirementIds, unmetRequirementIds: historical.unmetRequirementIds,
      }, concern, [...historical.metRequirementIds, ...historical.unmetRequirementIds])
      : null;
    const suppressRelaxedAccept = concern !== undefined && run.deliveryBasis === 'relaxed-accept' && replayed?.preservationChecks?.some(check => check.result !== 'pass');
    const suppressAccept = originalVerdict === 'accept' && replayed?.verdict === 'revise';
    rows.push({
      runKey: run.runKey, before, after: before && !suppressAccept && !suppressRelaxedAccept,
      currentSharpnessPolicy, judgePass: run.judge.overallPass, originalVerdict: originalVerdict ?? null,
      concernedAt: concern ?? null, replayedVerdict: replayed?.verdict ?? null,
      historicalCriticCrops: historical?.criticCropViews ?? null,
    });
  }
  return {
    root, judged: rows.length, unjudged,
    beforeAgreement: rows.filter(row => row.before === row.judgePass).length,
    afterAgreement: rows.filter(row => row.after === row.judgePass).length,
    withCurrentSharpnessPolicyAgreement: rows.filter(row => (row.after && !row.currentSharpnessPolicy) === row.judgePass).length,
    newlyWithheldJudgePasses: rows.filter(row => row.judgePass && row.before && !row.after).map(row => row.runKey),
    rows,
  };
}

// Only direct run receipts are read. The replay imports no model transport and never opens the heldout subtree.
if (!process.env.VITEST) {
  const reports = process.argv.slice(2);
  if (!reports.length) throw new Error('Supply one or more dev report directories.');
  const results = [];
  for (const report of reports) results.push(await replayDevReport(report));
  process.stdout.write(JSON.stringify(results, null, 2) + '\n');
}
