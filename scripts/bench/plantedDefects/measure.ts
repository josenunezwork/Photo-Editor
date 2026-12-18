// Hand-run, in no gate:
//   npx vite-node scripts/bench/plantedDefects/measure.ts --label <name> [--no-sheets]
//   npx vite-node scripts/bench/plantedDefects/measure.ts --score <e10-key.json> --picks "1,2;3,4;5"
// Measures E2 (which of 10 planted defect kinds, 50 trials each, are caught by `finishLocalMethodReview`)
// on synthetic scenes made in code only (`scripts/laneCheck/photoScenes.mjs`). Never opens a photo folder.
// Writes numbers and uncaught planted parameters (no pixels) to `.tmp/bench/plantedDefects/<label>.json`,
// and optionally writes three E10 contact sheets (150 tiles at 104 px, 6 uncaught planted each) into `.tmp/bench/plantedDefects/`.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { finishLocalMethodReview } from '@/lib/automation/generalImage/methodLocalRunner';
import { saveJpeg, shrink } from '../../laneCheck/photoScenes.mjs';
import { refuseHeldOut, validateLabel, writeBenchReceiptOnce } from '../draftKeep/shared';
import {
  buildPassingBaseCases,
  DEFECT_KINDS,
  mulberry32,
  PALE_SCENES,
  PASS_BAR,
  plantDefectOnDraft,
  TRIALS_PER_KIND,
  type DefectKindId,
  type KindResult,
  type PlantedDefectsReport,
  type PlantedTrialParams,
  type UncaughtPlantedRecord,
} from './helpers';

export { DEFECT_KINDS, mulberry32, solveLabDeltaForDe } from './helpers';

// 3x5 bitmap font for crisp tile numbers on E10 contact sheets (no external font or canvas dependency).
const DIGITS_3X5: Readonly<Record<string, readonly string[]>> = {
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '001', '010', '010'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
};

function drawTileLabel(sheet: Uint8Array, sheetW: number, ox: number, oy: number, text: string): void {
  const pad = 2;
  const charW = 4;
  const boxW = text.length * charW + pad * 2;
  const boxH = 5 + pad * 2;
  for (let y = 0; y < boxH; y += 1) {
    for (let x = 0; x < boxW; x += 1) {
      const p = ((oy + y) * sheetW + (ox + x)) * 4;
      sheet[p] = 24; sheet[p + 1] = 24; sheet[p + 2] = 28; sheet[p + 3] = 255;
    }
  }
  for (let i = 0; i < text.length; i += 1) {
    const glyph = DIGITS_3X5[text[i]!];
    if (!glyph) continue;
    for (let gy = 0; gy < 5; gy += 1) {
      for (let gx = 0; gx < 3; gx += 1) {
        if (glyph[gy]![gx] !== '1') continue;
        const p = ((oy + pad + gy) * sheetW + (ox + pad + i * charW + gx)) * 4;
        sheet[p] = 255; sheet[p + 1] = 255; sheet[p + 2] = 255; sheet[p + 3] = 255;
      }
    }
  }
}

export interface E10SheetKey {
  readonly label: string;
  readonly tilePx: number;
  readonly tilesPerSheet: number;
  readonly plantedPerSheet: number;
  readonly sheets: readonly {
    readonly sheet: number;
    readonly file: string;
    readonly plantedTileNumbers: readonly number[];
    readonly plantedKindsByTile: Readonly<Record<string, DefectKindId>>;
  }[];
}

export interface E10Score {
  readonly totalPlanted: number;
  readonly hits: number;
  readonly totalPicked: number;
  readonly pass: boolean;
  readonly perSheet: readonly { readonly sheet: number; readonly hits: number; readonly picked: number; readonly missed: readonly number[] }[];
}

export function scoreE10Picks(key: E10SheetKey, picksPerSheet: readonly (readonly number[])[]): E10Score {
  let totalPlanted = 0;
  let hits = 0;
  let totalPicked = 0;
  const perSheet: { sheet: number; hits: number; picked: number; missed: number[] }[] = [];
  for (let s = 0; s < key.sheets.length; s += 1) {
    const sheetKey = key.sheets[s]!;
    const truth = new Set(sheetKey.plantedTileNumbers);
    const picked = new Set((picksPerSheet[s] ?? []).filter(n => Number.isInteger(n) && n >= 1 && n <= key.tilesPerSheet));
    let sheetHits = 0;
    for (const n of picked) if (truth.has(n)) sheetHits += 1;
    const missed = sheetKey.plantedTileNumbers.filter(n => !picked.has(n));
    totalPlanted += sheetKey.plantedTileNumbers.length;
    hits += sheetHits;
    totalPicked += picked.size;
    perSheet.push({ sheet: sheetKey.sheet, hits: sheetHits, picked: picked.size, missed });
  }
  return {
    totalPlanted,
    hits,
    totalPicked,
    pass: hits >= 9 && totalPicked <= 30,
    perSheet,
  };
}

export function writeE10ContactSheets(
  outDir: string,
  label: string,
  unplantedTiles: readonly { readonly w: number; readonly h: number; readonly d: Uint8Array }[],
  uncaughtPlantedTiles: readonly { readonly kind: DefectKindId; readonly tile: { readonly w: number; readonly h: number; readonly d: Uint8Array } }[],
): E10SheetKey | null {
  if (unplantedTiles.length === 0 || uncaughtPlantedTiles.length < 6) return null;
  refuseHeldOut(outDir);
  mkdirSync(outDir, { recursive: true });
  const rand = mulberry32(0xe10c0de);
  const tilePx = 104, cols = 15, rows = 10, tilesPerSheet = cols * rows, plantedPerSheet = 6;
  const sheetW = cols * tilePx, sheetH = rows * tilePx;
  const sheets: E10SheetKey['sheets'][number][] = [];

  for (let s = 0; s < 3; s += 1) {
    const items: { tile: { w: number; h: number; d: Uint8Array }; plantedKind: DefectKindId | null }[] = [];
    for (let i = 0; i < tilesPerSheet - plantedPerSheet; i += 1) {
      items.push({ tile: unplantedTiles[Math.floor(rand() * unplantedTiles.length)]!, plantedKind: null });
    }
    for (let i = 0; i < plantedPerSheet; i += 1) {
      const picked = uncaughtPlantedTiles[Math.floor(rand() * uncaughtPlantedTiles.length)]!;
      items.push({ tile: picked.tile, plantedKind: picked.kind });
    }
    for (let i = items.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = items[i]!;
      items[i] = items[j]!;
      items[j] = tmp;
    }

    const pixels = new Uint8Array(sheetW * sheetH * 4).fill(236);
    const plantedTileNumbers: number[] = [];
    const plantedKindsByTile: Record<string, DefectKindId> = {};
    for (let idx = 0; idx < items.length; idx += 1) {
      const col = idx % cols, row = Math.floor(idx / cols);
      const ox = col * tilePx, oy = row * tilePx;
      const { tile, plantedKind } = items[idx]!;
      for (let y = 0; y < Math.min(tilePx, tile.h); y += 1) {
        const srcRow = y * tile.w * 4;
        const dstRow = ((oy + y) * sheetW + ox) * 4;
        pixels.set(tile.d.subarray(srcRow, srcRow + Math.min(tilePx, tile.w) * 4), dstRow);
      }
      for (let x = 0; x < tilePx; x += 1) {
        const p = (oy * sheetW + ox + x) * 4;
        pixels[p] = 210; pixels[p + 1] = 210; pixels[p + 2] = 214; pixels[p + 3] = 255;
      }
      for (let y = 0; y < tilePx; y += 1) {
        const p = ((oy + y) * sheetW + ox) * 4;
        pixels[p] = 210; pixels[p + 1] = 210; pixels[p + 2] = 214; pixels[p + 3] = 255;
      }
      const tileNumber = idx + 1;
      drawTileLabel(pixels, sheetW, ox + 2, oy + 2, String(tileNumber));
      if (plantedKind) {
        plantedTileNumbers.push(tileNumber);
        plantedKindsByTile[String(tileNumber)] = plantedKind;
      }
    }
    const fileName = `e10-${label}-sheet-${s + 1}.jpg`;
    saveJpeg(join(outDir, fileName), { w: sheetW, h: sheetH, d: pixels });
    sheets.push({ sheet: s + 1, file: fileName, plantedTileNumbers, plantedKindsByTile });
  }
  const key: E10SheetKey = { label, tilePx, tilesPerSheet, plantedPerSheet, sheets };
  writeBenchReceiptOnce(outDir, `e10-key-${label}`, key);
  return key;
}

export async function runPlantedDefectsExperiment(options: {
  readonly trialsPerKind?: number;
  readonly makeSheets?: boolean;
  readonly outDir?: string;
  readonly label?: string;
} = {}): Promise<Omit<PlantedDefectsReport, 'label' | 'commit'>> {
  const trialsPerKind = options.trialsPerKind ?? TRIALS_PER_KIND;
  const { totalBase, passing } = await buildPassingBaseCases();
  const passingByKey = new Map(passing.map(c => [c.key, c]));
  const palePassing = passing.filter(c => PALE_SCENES.has(c.scene));
  const handleGapPassing = passing.filter(c => c.scene === 'handle gap');

  const rand = mulberry32(0xe2defec7);
  const toneAxes: readonly NonNullable<PlantedTrialParams['toneAxis']>[] = ['L+', 'L-', 'a+', 'a-', 'b+', 'b-'];

  const kinds: KindResult[] = [];
  const uncaught: UncaughtPlantedRecord[] = [];
  const uncaughtTiles: { kind: DefectKindId; tile: { w: number; h: number; d: Uint8Array } }[] = [];

  for (const meta of DEFECT_KINDS) {
    const pool = meta.id === 'pale-part-erased'
      ? palePassing
      : meta.id === 'gap-filled'
        ? handleGapPassing
        : passing;

    let caught = 0;
    const caughtBy: Record<string, number> = {};
    const breakdown: Record<string, number> = {};
    const count = pool.length > 0 ? trialsPerKind : 0;

    for (let t = 0; t < count; t += 1) {
      const base = pool[Math.floor(rand() * pool.length)]!;
      const params: PlantedTrialParams = {
        kind: meta.id,
        baseKey: base.key,
        ...(meta.id === 'mark-corner' ? { corner: Math.floor(rand() * 4) } : {}),
        ...(meta.id === 'hairline-under' ? { hairlineGap: 3 + Math.floor(rand() * 4) } : {}),
        ...(meta.id === 'part-cut-off' ? { side: rand() < 0.5 ? 'left' : 'right' } : {}),
        ...(meta.id === 'tone-shift-de5' ? { toneAxis: toneAxes[Math.floor(rand() * toneAxes.length)]! } : {}),
        ...(meta.id === 'transform-3pct'
          ? {
              transformMode: t < Math.floor(count / 2) ? (rand() < 0.5 ? 'offset-x' : 'offset-y') : 'scale',
              transformSign: rand() < 0.5 ? 1 : -1,
            }
          : {}),
        ...(meta.id === 'patch-replaced-5pct' ? { patchJitterX: rand() * 2 - 1, patchJitterY: rand() * 2 - 1 } : {}),
      };

      const mutated = plantDefectOnDraft(base, params);
      const kept = await finishLocalMethodReview(mutated, base.draft.receipt, base.look.artifact.checks, {});

      if (meta.id === 'transform-3pct') {
        const sub = params.transformMode === 'scale' ? 'scale' : 'offset';
        breakdown[`${sub}Total`] = (breakdown[`${sub}Total`] ?? 0) + 1;
        if (kept.status !== 'checks-passed') breakdown[`${sub}Caught`] = (breakdown[`${sub}Caught`] ?? 0) + 1;
      }

      if (kept.status !== 'checks-passed') {
        caught += 1;
        const why = kept.receipt.failures.join('; ') || 'no-reason';
        caughtBy[why] = (caughtBy[why] ?? 0) + 1;
      } else {
        uncaught.push({ kind: meta.id, defectClass: meta.defectClass, params });
        if (options.makeSheets && uncaughtTiles.length < 180) {
          uncaughtTiles.push({
            kind: meta.id,
            tile: shrink({ w: kept.candidate.preview.width, h: kept.candidate.preview.height, d: kept.candidate.preview.rgba }, 104),
          });
        }
      }
    }

    kinds.push({
      number: meta.number,
      id: meta.id,
      name: meta.name,
      defectClass: meta.defectClass,
      eligibleBaseCases: pool.length,
      planted: count,
      caught,
      uncaught: count - caught,
      passBar: PASS_BAR,
      lookedAfter: count >= PASS_BAR && caught >= PASS_BAR,
      caughtBy,
      ...(Object.keys(breakdown).length > 0 ? { breakdown } : {}),
    });
  }

  let e10KeyFile: string | null = null;
  if (options.makeSheets && options.outDir && options.label) {
    const unplantedTiles = [...passingByKey.values()].map(c =>
      shrink({ w: c.keptPreview.width, h: c.keptPreview.height, d: c.keptPreview.rgba }, 104));
    const key = writeE10ContactSheets(options.outDir, options.label, unplantedTiles, uncaughtTiles);
    if (key) e10KeyFile = `e10-key-${options.label}.json`;
  }

  return {
    frame: 'shop',
    totalBaseCases: totalBase,
    passingBaseCases: passing.length,
    passingSceneNames: [...new Set(passing.map(c => c.scene))].sort(),
    kinds,
    uncaught,
    e10KeyFile,
  };
}

function argValue(args: readonly string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const scoreKeyPath = argValue(args, '--score');
  if (scoreKeyPath) {
    const safeKey = resolve(refuseHeldOut(scoreKeyPath));
    if (existsSync(safeKey)) refuseHeldOut(realpathSync(safeKey));
    const picksRaw = argValue(args, '--picks') ?? '';
    const picksPerSheet = picksRaw.split(';').map(group =>
      group.split(',').map(s => Number(s.trim())).filter(n => Number.isFinite(n) && n > 0));
    const key = JSON.parse(readFileSync(safeKey, 'utf8')) as E10SheetKey;
    const score = scoreE10Picks(key, picksPerSheet);
    console.log(
      `E10 score: hits=${score.hits}/${score.totalPlanted} picked=${score.totalPicked} `
      + `verdict=${score.pass ? 'PASS' : 'FAIL'} (bar: >=9/18 hits and <=30 picked)`,
    );
    return;
  }

  const label = validateLabel(argValue(args, '--label') ?? 'run');
  const makeSheets = !args.includes('--no-sheets');
  const repoRoot = resolve(import.meta.dirname, '../../..');
  const outDir = join(repoRoot, '.tmp/bench/plantedDefects');
  if (existsSync(join(outDir, `${label}.json`))) {
    throw new Error(`Receipt ${join(outDir, `${label}.json`)} already exists; pick a new --label.`);
  }
  let commit: string | null = null;
  try {
    commit = execFileSync('git', ['rev-parse', '--short=10', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim();
  } catch {
    commit = null;
  }

  const started = performance.now();
  const result = await runPlantedDefectsExperiment({ makeSheets, outDir, label });
  const elapsedSec = Math.round((performance.now() - started) / 100) / 10;
  const report: PlantedDefectsReport = { label, commit, ...result };
  const file = writeBenchReceiptOnce(outDir, label, report);

  console.log(`E2 plantedDefects (${elapsedSec}s): base=${report.passingBaseCases}/${report.totalBaseCases}`);
  for (const kind of report.kinds) {
    const topBy = Object.entries(kind.caughtBy).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join(', ');
    console.log(
      `  #${String(kind.number).padStart(2)} ${kind.id.padEnd(20)} eligible=${String(kind.eligibleBaseCases).padStart(2)} `
      + `caught=${String(kind.caught).padStart(2)}/${kind.planted} ${kind.lookedAfter ? 'PASS' : 'FAIL'}`
      + (topBy ? `  [${topBy}]` : ''),
    );
  }
  console.log(`uncaught total: ${report.uncaught.length}`);
  if (report.e10KeyFile) console.log(`E10 sheets written with key .tmp/bench/plantedDefects/${report.e10KeyFile}`);
  console.log(`wrote ${file}`);
}

if (!process.env.VITEST && /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(process.argv[1] ?? '')) {
  await main();
}
