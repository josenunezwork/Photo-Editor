import { join } from 'node:path';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import { rastersIdenticalInRoi, type RenderedLayerCandidate } from '@/lib/automation/generalImage/sources/compete';
import { readImageRgba } from './imageIo';
import { developmentPath } from './removalPhysicsBank';
import type { RehearsalCase, RehearsalCompetitionFrame } from './rehearseStructuredRemoval';

type FluxTools = typeof import('@/lib/automation/generalImage/sources/boundaryFlux');
const fluxTools = Object.values(import.meta.glob<FluxTools>(
  '/src/lib/automation/generalImage/sources/boundaryFlux.ts', { eager: true },
))[0];

function traceCompetition(frame: RehearsalCompetitionFrame) {
  const { competition, matte, working } = frame;
  if (!fluxTools?.measureBoundaryFlux || !matte || competition?.boundaryFluxWitnesses === undefined) return;
  const witnesses = fluxTools.traceBoundaryFlux(working, matte);
  const distinct: RenderedLayerCandidate[] = [];
  for (const candidate of competition.candidates) {
    if (!candidate.score.passedHardChecks || candidate.proposal.sourceKind === 'fill:continue-seam'
      || distinct.some(previous => rastersIdenticalInRoi(previous.raster, candidate.raster, matte.roi))) continue;
    distinct.push(candidate);
  }
  return {
    roi: matte.roi,
    witnesses: witnesses.map(({ face, weight, exterior: [a, b] }) => ({
      face, weight, contrast: a.reduce((sum, channel, i) => sum + Math.abs(channel - b[i]!), 0) / 3,
    })),
    candidates: distinct.map(candidate => ({
      id: candidate.proposal.id,
      score: candidate.score.compositeScore,
      ...fluxTools.measureBoundaryFlux(candidate.raster, witnesses),
    })),
  };
}

export interface RemovalTruthObservation {
  readonly family: string;
  readonly grid: 'working' | 'native';
  readonly winner: string;
  readonly drafts: number;
  readonly witnesses?: number;
  readonly loss?: number;
  readonly oracle?: number;
  readonly oracleWinner?: string;
  readonly flux?: ReturnType<typeof traceCompetition>;
  readonly candidateLosses?: Readonly<Record<string, number>>;
}

interface TruthFiles {
  readonly directory: string;
  readonly clean: string;
  readonly ink: string;
  readonly shadow?: string;
}

function readRaster(files: TruthFiles, name: string): Promise<Raster> {
  return developmentPath(join(files.directory, name)).then(path => readImageRgba(path));
}

function truthPixels(ink: Raster, shadow: Raster | undefined, { width, height }: Raster) {
  const support = new Uint8Array(width * height);
  for (let y = 0; y < ink.height; y++) {
    const row = Math.floor(y * height / ink.height) * width;
    for (let x = 0; x < ink.width; x++) {
      const offset = (y * ink.width + x) * 4;
      const label = ink.data[offset] ? 2 : shadow?.data[offset] ? 1 : 0;
      if (!label) continue;
      const p = row + Math.floor(x * width / ink.width);
      support[p] = Math.max(support[p]!, label);
    }
  }
  const inkPixels: number[] = [], shadowPixels: number[] = [];
  for (let p = 0; p < support.length; p++) {
    if (support[p] === 2) inkPixels.push(p * 4);
    if (support[p] === 1) shadowPixels.push(p * 4);
  }
  if (!inkPixels.length) throw new Error('Expected a nonempty planted mark.');
  return { inkPixels, shadowPixels };
}

async function truthScorer(files: TruthFiles, { native, keepGrid }: RehearsalCompetitionFrame) {
  const [clean, ink, shadow] = await Promise.all([
    readRaster(files, files.clean),
    readRaster(files, files.ink),
    files.shadow && readRaster(files, files.shadow),
  ]);
  for (const image of [clean, ink, shadow]) {
    if (image && (image.width !== native.width || image.height !== native.height)) {
      throw new Error('Truth does not align with the retained source grid.');
    }
  }
  const { width, height } = keepGrid;
  const reference = clean.width === width && clean.height === height
    ? clean.data : downsampleWholePhotoRgba(clean.data, clean.width, clean.height, width, height);
  const { inkPixels, shadowPixels } = truthPixels(ink, shadow || undefined, keepGrid);
  const meanError = (after: Uint8Array, region: readonly number[]) => {
    let error = 0;
    for (const i of region) {
      error += Math.abs(after[i]! - reference[i]!)
        + Math.abs(after[i + 1]! - reference[i + 1]!) + Math.abs(after[i + 2]! - reference[i + 2]!);
    }
    return error / (3 * region.length);
  };
  return (candidate: Raster) => {
    if (candidate.width !== width || candidate.height !== height) throw new Error('Draft and truth grids differ.');
    const inkError = meanError(candidate.data, inkPixels);
    return shadowPixels.length ? (inkError + meanError(candidate.data, shadowPixels)) / 2 : inkError;
  };
}

export async function observeRemovalTruth(
  item: RehearsalCase, frame: RehearsalCompetitionFrame, bank: string, physics: string,
): Promise<RemovalTruthObservation> {
  const { competition, keepGrid, native } = frame;
  const retained = item.group === 'retained';
  const v2 = item.id.startsWith('v2-');
  const observation: RemovalTruthObservation = {
    family: retained ? item.group : `${v2 ? 'v2' : 'v1'}/${item.group}`,
    grid: keepGrid === native ? 'native' : 'working',
    winner: competition?.winner.proposal.id ?? 'no-draft',
    drafts: competition?.candidates.length ?? 0,
    witnesses: competition?.boundaryFluxWitnesses,
    flux: traceCompetition(frame),
  };
  // Only the planted retained examples have a matching clean reference.
  const files = retained ? (/^R(0[1-4]|12)-/.test(item.id) ? {
    directory: join(physics, `v2-${item.id.toLowerCase()}`), clean: 'clean-original.png', ink: 'ink.png',
  } : null) : {
    directory: bank, clean: 'clean.png', ink: 'ink.png', shadow: v2 ? 'shadow.png' : 'footprint.png',
  };
  if (!files) return observation;
  const score = await truthScorer(files, frame);
  if (!competition) {
    const loss = score(keepGrid);
    return { ...observation, loss, oracle: loss, oracleWinner: observation.winner };
  }
  const ranked = competition.candidates.map(candidate => ({
    id: candidate.proposal.id, loss: score(frame.draft(candidate)),
  })).sort((a, b) => a.loss - b.loss);
  const picked = ranked.find(candidate => candidate.id === observation.winner);
  if (!picked || !ranked[0]) throw new Error('The routed draft is absent from its competition.');
  return { ...observation, loss: picked.loss, oracle: ranked[0].loss, oracleWinner: ranked[0].id,
    candidateLosses: Object.fromEntries(ranked.map(candidate => [candidate.id, candidate.loss])) };
}
