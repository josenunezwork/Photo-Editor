// `npm run bench:speed`: seven wall-clock steps a person waits through, from a fixed photo set, printed as one
// table plus `TOTAL <s>s (median)`, and a numeric JSON receipt under .tmp/bench/speed/. How to run it and what
// each step's start and end events are: docs/agents/speed-benchmark.md.
import { execFileSync } from 'node:child_process';
import { get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';
import { cpus, totalmem, arch, platform, release } from 'node:os';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

import { chromium } from '@playwright/test';

import { smbMailboxPhotoNames } from '../../../tests/runner/smb-development-photo-files';
import { headlessLaunchOptions } from '../../headlessBrowser/launchOptions.mjs';
import { runAskPass, startReplayEngine } from './askSteps';
import { runBrowserPass } from './browserSteps';
import { CLI_COMMAND, listCpuProfiles, removeCliStage, runCliOnce, stageCliInputs } from './cliStep';
import {
  ASK_STEP, BENCH_VIEWPORT, BROWSER_STEPS, PHOTO_STEPS, buildReceipt, formatAskStages, defaultPhotoNames, findDefinitionLine, formatTable, hashInputs, parseListFile, parseSpeedBenchArgs,
  refuseHeldOutPath, resolveOut, round3, stepStats, topSelfTime, worstStep,
  type AskRun, type CpuProfile, type CpuProfileSummary, type HotSpot, type MachineInfo, type SpeedStep, type StepStats,
} from './core';

const repoRoot = resolve(import.meta.dirname, '../../..');

function git(args: string[]): string | null {
  try {
    return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

/** The development photos live git-ignored in the main checkout; worktrees reach them through the common git dir. */
function defaultFolder(): string {
  const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir']);
  const checkout = common ? dirname(common) : repoRoot;
  return join(checkout, 'tests/fixtures/photos/smb/mailboxes');
}

/** node:http, not fetch: undici refuses port 4190 (on the WHATWG bad-port list). */
async function previewCommit(url: string): Promise<string | null> {
  const target = new URL('/__meta.json', url);
  const getter = target.protocol === 'https:' ? httpsGet : httpGet;
  return new Promise(resolveSha => {
    const request = getter(target, { timeout: 5000 }, response => {
      let body = '';
      response.setEncoding('utf8').on('data', (chunk: string) => { body += chunk; }).on('end', () => {
        try {
          const meta = JSON.parse(body) as { sha?: unknown };
          resolveSha(response.statusCode === 200 && typeof meta.sha === 'string' ? meta.sha : null);
        } catch {
          resolveSha(null);
        }
      });
    });
    request.on('timeout', () => request.destroy());
    request.on('error', () => resolveSha(null));
  });
}

function machineInfo(): MachineInfo {
  const cpuList = cpus();
  return { platform: platform(), release: release(), arch: arch(), cpuModel: cpuList[0]?.model ?? 'unknown', cpuCount: cpuList.length, memoryGiB: Math.round(totalmem() / 2 ** 30) };
}

/** Maps repo .ts hot spots from transformed lines back to the source line that defines the function. */
async function toSourceLines(spots: readonly HotSpot[]): Promise<HotSpot[]> {
  return Promise.all(spots.map(async spot => {
    const match = /^((?:src|scripts|tests)\/.+\.tsx?):\d+$/u.exec(spot.location);
    if (!match) return spot;
    const line = findDefinitionLine(await readFile(resolve(repoRoot, match[1]!), 'utf8').catch(() => ''), spot.functionName);
    return { ...spot, location: line === null ? `${spot.location} (transformed line)` : `${match[1]!}:${line.toString()}` };
  }));
}

async function summarizeProfiles(step: SpeedStep, profiles: CpuProfile[]): Promise<CpuProfileSummary> {
  const { hotSpots, totalMs, gcMs } = topSelfTime(profiles, 3, repoRoot);
  return { step, profiles: profiles.length, totalMs, gcMs, hotSpots: await toSourceLines(hotSpots) };
}

async function main(): Promise<void> {
  const options = parseSpeedBenchArgs(process.argv.slice(2));
  const startedAt = new Date();
  // A run of only the Ask step reads no photo folder: it opens a synthetic photo.
  const wantPhotos = options.steps.some(step => PHOTO_STEPS.includes(step));
  const folder = wantPhotos ? refuseHeldOutPath(options.folder ?? defaultFolder(), 'folder') : null;
  const names = !wantPhotos ? [] : options.list ? parseListFile(await readFile(refuseHeldOutPath(options.list, 'list'), 'utf8')) : defaultPhotoNames(smbMailboxPhotoNames);
  const inputs = folder === null ? [] : await hashInputs(folder, names);
  console.log(`speed bench: ${inputs.length.toString()} photos, ${options.runs.toString()} runs, profile ${options.profile}, url ${options.url}`);

  const runs: Partial<Record<SpeedStep, number[]>> = {};
  const push = (step: SpeedStep, value: number): void => { (runs[step] ??= []).push(value); };
  const nonLoopback: string[] = [];
  let chromiumVersion = null as string | null;
  let cpuProfile = null as CpuProfileSummary | null;
  const profileDir = resolve(repoRoot, '.tmp/bench/speed/profiles', startedAt.toISOString().replace(/[:.]/gu, '-'));

  const wantAsk = options.steps.includes(ASK_STEP);
  const wantBrowser = options.steps.some(step => BROWSER_STEPS.includes(step));
  const previewSha = wantBrowser || wantAsk ? await previewCommit(options.url) : null;
  const askRuns: AskRun[] = [];
  if (wantAsk) {
    const engine = await startReplayEngine(options.enginePort, options.url);
    const browser = await chromium.launch(headlessLaunchOptions({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }));
    try {
      chromiumVersion = browser.version();
      for (let run = 1; run <= options.runs; run += 1) {
        const result = await runAskPass(browser, { url: options.url, engine, profile: options.profile });
        nonLoopback.push(...result.nonLoopbackRequests);
        askRuns.push(result.run);
        push(ASK_STEP, result.run.seconds);
        console.log(`  Ask run ${run.toString()}/${options.runs.toString()}: ${result.run.seconds.toFixed(3)}s (${Object.entries(result.run.stages).map(([stage, value]) => `${stage} ${value.toFixed(3)}`).join(', ')}; load ${result.run.loadAverage1m.toFixed(1)})`);
      }
      if (options.cpuProfile === ASK_STEP) {
        const result = await runAskPass(browser, { url: options.url, engine, profile: options.profile, cpuProfile: true });
        nonLoopback.push(...result.nonLoopbackRequests);
        if (result.cpuProfile) {
          await mkdir(profileDir, { recursive: true });
          await writeFile(join(profileDir, `${ASK_STEP}.cpuprofile`), JSON.stringify(result.cpuProfile));
          cpuProfile = await summarizeProfiles(ASK_STEP, [result.cpuProfile]);
        }
      }
    } finally {
      await browser.close();
      await engine.close();
    }
  }
  if (wantBrowser) {
    const browser = await chromium.launch(headlessLaunchOptions({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }));
    try {
      chromiumVersion = browser.version();
      for (let run = 1; run <= options.runs; run += 1) {
        const result = await runBrowserPass(browser, { url: options.url, inputs, profile: options.profile, steps: options.steps });
        nonLoopback.push(...result.nonLoopbackRequests);
        for (const step of options.steps) {
          const value = result.seconds[step];
          if (value !== undefined) push(step, value);
        }
        console.log(`  browser run ${run.toString()}/${options.runs.toString()}: ${options.steps.filter(step => result.seconds[step] !== undefined).map(step => `${step} ${result.seconds[step]!.toFixed(3)}s`).join(', ')}`);
      }
      if (options.cpuProfile && BROWSER_STEPS.includes(options.cpuProfile)) {
        const result = await runBrowserPass(browser, { url: options.url, inputs, profile: options.profile, steps: [options.cpuProfile], cpuProfileStep: options.cpuProfile });
        nonLoopback.push(...result.nonLoopbackRequests);
        if (result.cpuProfile) {
          await mkdir(profileDir, { recursive: true });
          await writeFile(join(profileDir, `${options.cpuProfile}.cpuprofile`), JSON.stringify(result.cpuProfile));
          cpuProfile = await summarizeProfiles(options.cpuProfile, [result.cpuProfile]);
        }
      }
    } finally {
      await browser.close();
    }
  }

  let cli = null as { command: string; exitCodes: number[]; released: number[]; held: number[] } | null;
  if (options.steps.includes('cli-batch')) {
    const stage = await stageCliInputs(inputs);
    try {
      cli = { command: CLI_COMMAND, exitCodes: [], released: [], held: [] };
      for (let run = 1; run <= options.runs; run += 1) {
        const result = await runCliOnce({ repoRoot, stage, runIndex: run });
        push('cli-batch', result.seconds);
        cli.exitCodes.push(result.exitCode);
        cli.released.push(result.released);
        cli.held.push(result.held);
        console.log(`  CLI run ${run.toString()}/${options.runs.toString()}: ${result.seconds.toFixed(3)}s (exit ${result.exitCode.toString()}, ${result.released.toString()} released, ${result.held.toString()} held)`);
      }
      if (options.cpuProfile === 'cli-batch') {
        await mkdir(profileDir, { recursive: true });
        const cpuDir = await mkdtemp(join(profileDir, 'cli-'));
        const existing = process.env.NODE_OPTIONS ? `${process.env.NODE_OPTIONS} ` : '';
        await runCliOnce({ repoRoot, stage, runIndex: options.runs + 1, env: { NODE_OPTIONS: `${existing}--cpu-prof --cpu-prof-dir=${cpuDir}` } });
        const files = await listCpuProfiles(cpuDir);
        const profiles = await Promise.all(files.map(async file => JSON.parse(await readFile(file, 'utf8')) as CpuProfile));
        cpuProfile = await summarizeProfiles('cli-batch', profiles);
      }
    } finally {
      await removeCliStage(stage);
    }
  }

  const receipt = buildReceipt({
    createdAt: startedAt,
    previewCommit: previewSha,
    checkoutCommit: git(['rev-parse', 'HEAD']),
    checkoutDirty: (() => { const status = git(['status', '--porcelain', '--untracked-files=no']); return status === null ? null : status.length > 0; })(),
    machine: machineInfo(),
    node: process.version,
    chromium: chromiumVersion,
    profile: options.profile,
    viewport: BENCH_VIEWPORT,
    runsPerStep: options.runs,
    inputs,
    cli,
    runs,
    nonLoopbackRequests: nonLoopback.length,
    cpuProfile,
    askRuns,
  });
  const out = resolveOut(options.out, repoRoot, startedAt);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, JSON.stringify(receipt, null, 2) + '\n');

  const stats: Partial<Record<SpeedStep, StepStats>> = {};
  for (const [step, values] of Object.entries(runs) as [SpeedStep, number[]][]) stats[step] = stepStats(values);
  console.log('');
  console.log(formatTable(stats, runs));
  if (receipt.ask) console.log(formatAskStages(receipt.ask));
  console.log(`worst step: ${worstStep(stats) ?? 'none'} · preview ${previewSha ?? 'unknown'} · checkout ${receipt.checkoutCommit?.slice(0, 9) ?? 'unknown'}${receipt.checkoutDirty ? ' (dirty)' : ''}`);
  if (cpuProfile) {
    console.log(`hot spots (${cpuProfile.step}, ${cpuProfile.profiles.toString()} profile(s), ${round3(cpuProfile.totalMs / 1000).toString()}s sampled, GC ${round3(cpuProfile.gcMs / 1000).toString()}s; files in ${profileDir}):`);
    for (const spot of cpuProfile.hotSpots) console.log(`  ${spot.selfMs.toFixed(1)} ms self (${(spot.selfShare * 100).toFixed(1)}%)  ${spot.functionName}  ${spot.location}`);
  }
  console.log(`receipt: ${out}`);
  if (nonLoopback.length > 0) {
    console.error(`FAILED: ${nonLoopback.length.toString()} request(s) left this machine (${[...new Set(nonLoopback)].join(', ')}).`);
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(`speed bench failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
