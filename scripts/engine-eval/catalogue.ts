import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, rename } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { AGY_CLI_DEFAULT_EXECUTABLE, runAgyCliProcess, verifyAgyExecutable } from '../generalImageWorker/agyCliProcess';
import type { AgyPromptBlock } from '../generalImageWorker/agyCliProtocol';
import { compactCodexOutputSchema } from '../generalImageWorker/codexCliOutputSchema';
import {
  CODEX_CLI_DEFAULT_EXECUTABLE, codexProcessRefusalCause, runCodexCliProcess, verifyCodexExecutable,
} from '../generalImageWorker/codexCliProcess';
import { installedPlannerProfile } from '../generalImageWorker/engineSettings';
import {
  installedMethodAuthoringCatalog, prepareMethodAuthoringContract, projectMethodAuthoringImages, validateAuthoredMethod,
  type MethodAuthoringAdmission,
} from '../generalImageWorker/methodAuthoring';
import { runMethodFiles, writeVerified, type MethodRunRow } from '../catalogue/methodRun';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { PROJECT_METHOD_AUTHORING } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import { digestGeneralImageMethodDefinition, parseStoredGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { handBuiltMethodVersion, newProjectMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { readAgyCalibrationAnswer } from './calibrationJudge';
import { encodePngBytes, readImageRgba, resizeRgbaBilinear } from './imageIo';
import type { CodexQuotaPause } from './codexQuota';
import type { EvalTaskDefinition } from './types';

// A 512 px RGBA PNG fits the authoring request limit even when the preview cannot be compressed.
const CATALOGUE_SAMPLE_EDGE = Math.min(512, PROJECT_METHOD_AUTHORING.previewEdge);
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const save = async (path: string, value: unknown) => {
  const bytes = Buffer.from(JSON.stringify(value, null, 2) + '\n');
  await writeVerified(path, bytes, hash(bytes));
};
const fetchSaved = async (path: string): Promise<unknown> => {
  try { return JSON.parse(await readFile(path, 'utf8')) as unknown; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
};

export interface CatalogueAuthorRoute {
  readonly provider?: 'codex-cli' | 'agy-cli';
  readonly model: string;
  readonly executable?: string;
  readonly serviceTier?: 'default' | 'fast';
  readonly timeoutMs: number;
}

async function askCataloguePlanner(admission: MethodAuthoringAdmission, route: CatalogueAuthorRoute, signal: AbortSignal) {
  const deadline = performance.now() + route.timeoutMs;
  if (route.provider === 'agy-cli') {
    const contract = prepareMethodAuthoringContract(admission, admission.samples, 'gemini');
    const path = route.executable ?? AGY_CLI_DEFAULT_EXECUTABLE;
    const [bytes, sha256, versionLine] = (await installedPlannerProfile('agy-cli', path, { PATH: process.env.PATH })).split(':');
    if (!bytes || !sha256 || !versionLine || !/^[0-9.]+$/.test(versionLine)) throw new Error('Invalid Antigravity CLI version.');
    const executable = await verifyAgyExecutable(path, signal, deadline, {
      bytes: Number(bytes), sha256, versionLine, version: versionLine,
    });
    const sampleMetadata = JSON.stringify(contract.images.map(({ dataUrl: _data, ...metadata }) => metadata));
    const schemaText = JSON.stringify(contract.schema);
    const promptBlocks: AgyPromptBlock[] = [{
      type: 'text',
      text: [
        contract.instructions,
        contract.metadata,
        sampleMetadata,
        `Return ONLY one raw JSON object matching this JSON Schema (no prose, no markdown fences, no tool calls):\n${schemaText}`,
      ].join('\n\n'),
    }];
    for (const image of contract.images) {
      const mimeType = image.dataUrl.startsWith('data:image/jpeg') ? 'image/jpeg' : 'image/png';
      promptBlocks.push(
        { type: 'text', text: `Sample image ${image.id} (${image.width}x${image.height})` },
        { type: 'image', mimeType, data: image.dataUrl.split(',')[1]! },
      );
    }
    const response = await runAgyCliProcess({
      executable, model: route.model, effort: 'low', systemAppend: contract.instructions, promptBlocks, deadline,
    }, signal);
    if (response.receipt.exitCode !== 0 || response.receipt.failure || response.receipt.permissionDenials) {
      const cause = response.usageLimited ? 'allowance-exhausted' : response.notSignedIn ? 'provider-auth' : undefined;
      const detail = response.usageLimited
        ? 'agy-cli:catalogue:usage-limit'
        : `agy-cli:catalogue:${response.receipt.failure ?? 'exit'}${response.receipt.errorDetail ? ` (${response.receipt.errorDetail})` : ''}`;
      throw new GeneralImageModelTurnError('provider-refused', null, detail, cause);
    }
    return JSON.parse(readAgyCalibrationAnswer(response.stdout)) as unknown;
  }
  const projected = projectMethodAuthoringImages(admission, admission.samples, 'codex-cli');
  const path = route.executable ?? CODEX_CLI_DEFAULT_EXECUTABLE;
  const [bytes, sha256, versionLine] = (await installedPlannerProfile('codex-cli', path, { PATH: process.env.PATH })).split(':');
  if (!bytes || !sha256 || !versionLine || !/^codex-cli [0-9.]+$/.test(versionLine)) throw new Error('Invalid Codex CLI version.');
  const executable = await verifyCodexExecutable(path, signal, deadline, {
    bytes: Number(bytes), sha256, versionLine, version: versionLine.slice('codex-cli '.length),
  });
  const response = await runCodexCliProcess({
    executable, model: route.model, effort: 'low', serviceTier: route.serviceTier,
    subscriptionOnly: true, deadline, beforeDispatch: () => signal.throwIfAborted(),
    prompt: projected.prompt,
    schemaText: compactCodexOutputSchema(JSON.parse(projected.schemaText), projected.schemaText),
    images: projected.images,
  }, signal);
  if (response.receipt.exitCode !== 0 || response.receipt.failure) {
    const detail = response.providerHttpStatus === 402 ? 'codex-cli:catalogue:402' : 'Catalogue authoring did not complete.';
    throw new GeneralImageModelTurnError('provider-refused', null, detail, codexProcessRefusalCause(response));
  }
  return JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(response.lastMessage)) as unknown;
}

async function authorCatalogueMethod(input: CatalogueSetInput, paths: readonly string[], onDispatch: () => void) {
  const goal = input.task.prompt;
  const size = /\b(\d+)\s*[×x]\s*(\d+)\s*px\b/i.exec(goal);
  const padding = /\b(\d+)\s*px (?:of padding|on each end)/i.exec(goal);
  if (!size || !padding) throw new Error('Catalogue framing requires explicit dimensions and pixel padding.');
  const width = Number(size[1]), height = Number(size[2]);
  const margin = Number(padding[1]) / Math.max(width, height);
  const removeBadge = /(?:^|[.!?]\s+)remove (?:the|any|a|an) (?:[a-z-]+ ){0,3}corner (?:brand )?(?:badge|logo)\b/i.test(goal);
  const logos = { policy: removeBadge ? 'remove' : 'keep' } as const;
  if (!input.route) {
    // The offline fixture derives layout from the same user prompt the live planner receives.
    return handBuiltMethodVersion({
      name: 'Catalogue framing', request: goal, size: { width, height },
      margin, background: '#ffffff', shadow: 'remove',
      logos,
    });
  }
  // First, middle and last are selected without consulting the judge, labels, or any result.
  const indexes = [0, Math.floor(paths.length / 2), paths.length - 1];
  const samples = [];
  for (const index of indexes) {
    input.signal.throwIfAborted();
    const source = await readImageRgba(paths[index]!);
    const scale = Math.min(1, CATALOGUE_SAMPLE_EDGE / Math.max(source.width, source.height));
    const width = Math.max(1, Math.round(source.width * scale)), height = Math.max(1, Math.round(source.height * scale));
    const preview = resizeRgbaBilinear(source, width, height);
    samples.push({
      id: `sample-${samples.length + 1}`, role: 'sample' as const, width, height,
      dataUrl: 'data:image/png;base64,' + Buffer.from(encodePngBytes(preview)).toString('base64'),
    });
  }
  const admission: MethodAuthoringAdmission = {
    runId: input.setKey,
    request: goal,
    references: [
      'The catalogue runner handles repeated corner badges locally. Author the requested framing and background as a single method.',
      `Set targetProfile to ${width} × ${height} px with background #ffffff, and frame-subject margin to ${margin}.`,
      'Preserve original tone with a null referenceProfileDigest. Copy the installed full-resolution resource limits exactly.',
      'Include output-size, source-preservation, subject-position, subject-fill, background-evenness and background-residual. Mark all six required and set source-preservation maximum to 0.',
    ].join(' '),
    samples, catalog: await installedMethodAuthoringCatalog(), recipient: input.route.provider === 'agy-cli' ? 'gemini' : 'codex-cli',
    capMicros: PROJECT_METHOD_AUTHORING.capMicros, expiresAt: Date.now() + input.route.timeoutMs,
  };
  const route = input.route;
  const dispatch = () => {
    input.signal.throwIfAborted();
    onDispatch();
    // A live authoring claim can be retried only after its method has been saved or dispatch was prevented.
    const signal = input.finishLiveAuthoring ? new AbortController().signal : input.signal;
    return (input.askPlanner ?? askCataloguePlanner)(admission, route, signal);
  };
  const proposal = await (input.codexQuota && route.provider !== 'agy-cli' ? input.codexQuota.run(dispatch, input.signal) : dispatch());
  const method = validateAuthoredMethod(proposal, admission);
  const { artifact } = method;
  const frame = artifact.helpers.find(helper => helper.op === 'frame-subject');
  const marginBinding = frame?.margin;
  const authoredMargin = typeof marginBinding === 'object'
    ? method.parameters.find(parameter => parameter.name === marginBinding.parameter)?.default
    : marginBinding;
  if (artifact.targetProfile.width !== width || artifact.targetProfile.height !== height
    || artifact.targetProfile.background.toLowerCase() !== '#ffffff'
    || typeof authoredMargin !== 'number' || Math.abs(authoredMargin - margin) > 1e-6
    || artifact.capabilities?.length || !artifact.helpers.some(helper => helper.op === 'background-fill')) {
    throw new Error('The authored method does not match the catalogue layout request.');
  }
  // Badge removal uses the installed repeated-mark capability, which is outside the planner's authoring grammar.
  return newProjectMethodVersion({
    ...method, artifact: { ...method.artifact, limits: admission.catalog.limits, logos },
  }, input.route.model);
}

interface CatalogueSetInput {
  readonly task: EvalTaskDefinition;
  readonly setKey: string;
  readonly paths: readonly string[];
  readonly out: string;
  readonly route: CatalogueAuthorRoute | null;
  readonly codexQuota?: CodexQuotaPause;
  readonly signal: AbortSignal;
  readonly finishLiveAuthoring?: boolean;
  readonly expectedMethodDigest?: string;
  readonly onProgress?: Parameters<typeof runMethodFiles>[0]['onProgress'];
  readonly execute?: Parameters<typeof runMethodFiles>[0]['execute'];
  readonly askPlanner?: typeof askCataloguePlanner;
}

export async function runEvalCatalogueSet(input: CatalogueSetInput) {
  if (input.paths.length < 3) throw new Error('Catalogue authoring requires at least three source photos.');
  const paths: string[] = [];
  const sourceDigests: string[] = [];
  for (const path of input.paths) {
    input.signal.throwIfAborted();
    const resolved = await realpath(path);
    paths.push(resolved);
    sourceDigests.push(hash(await readFile(resolved)));
  }
  let root = dirname(paths[0]!);
  while (paths.some(path => relative(root, path).startsWith('..' + sep))) root = dirname(root);
  const sources = paths.map(path => relative(root, path));
  const binding = JSON.stringify({ goal: input.task.prompt, sources, sourceDigests, route: input.route });
  await mkdir(input.out, { recursive: true });
  const methodPath = join(input.out, 'method.json');
  const claimPath = join(input.out, 'author-started.json');
  const localRoot = join(input.out, 'local');
  let version: GeneralImageMethodVersion;
  let authoringMs: number;
  const saved = await fetchSaved(methodPath);
  if (!saved) {
    if (input.expectedMethodDigest) throw new Error('The saved method for the existing catalogue receipts is missing.');
    input.signal.throwIfAborted();
    // A killed live authoring call has an uncertain dispatch. Keep its claim and require a new run.
    // Offline authoring has no side effect and can be retried up to the point the method is committed.
    if (input.route) {
      try { await save(claimPath, { binding }); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
          throw new Error('Catalogue authoring already started. Use a fresh output directory to authorize a new attempt.');
        }
        throw error;
      }
    }
    const started = performance.now();
    let dispatched = false;
    try {
      version = await authorCatalogueMethod(input, paths, () => { dispatched = true; });
    } catch (error) {
      if (input.route && input.finishLiveAuthoring && input.signal.aborted && !dispatched) {
        await rename(claimPath, `${claimPath}.interrupted-${randomUUID()}`);
      }
      throw error;
    }
    authoringMs = Math.round(performance.now() - started);
    await save(methodPath, { binding, version, authoringMs });
  } else {
    const entry = saved as { binding?: unknown; version?: unknown; authoringMs?: unknown };
    const checked = parseStoredGeneralImageMethodVersion(entry.version);
    if (entry.binding !== binding || checked?.definition.schema !== 'general-image-method-v6'
      || await digestGeneralImageMethodDefinition(checked.definition) !== checked.contentDigest
      || (input.expectedMethodDigest !== undefined && checked.contentDigest !== input.expectedMethodDigest)
      || typeof entry.authoringMs !== 'number' || !Number.isSafeInteger(entry.authoringMs) || entry.authoringMs < 0) {
      throw new Error('Saved catalogue method does not match this source set or authoring route. Use a fresh output directory.');
    }
    version = checked;
    authoringMs = entry.authoringMs;
  }
  input.signal.throwIfAborted();
  const receipt = await runMethodFiles({
    method: version.definition, input: root, sources, out: localRoot, resume: true, jobs: 1,
    signal: input.signal, execute: input.execute, onProgress: input.onProgress,
  });
  for (const [index, row] of receipt.rows.entries()) {
    if (row.sourceSha256 !== null && row.sourceSha256 !== sourceDigests[index]) throw new Error('A catalogue source changed during processing.');
  }
  return { receipt, localRoot, sourceDigests, authoringMs, authorCalls: input.route ? 1 : 0 };
}

/** A verified local output stays local. Each refusal carries its own source and reason to the exception runner. */
export async function dispatchCataloguePhotos<Photo extends { readonly photoIndex: number }, Result>(
  batch: readonly MethodRunRow[], photos: readonly Photo[], signal: AbortSignal,
  local: (photo: Photo, row: MethodRunRow) => Promise<Result>,
  exception: (photo: Photo, row: MethodRunRow) => Promise<Result>,
): Promise<readonly Result[]> {
  const members = photos.map(photo => ({ photo, row: batch[photo.photoIndex]! }));
  const results: Result[] = [];
  // Retain the local results before an exception can exhaust the run's allowance.
  for (const [status, run] of [['written', local], ['needs-check', exception]] as const) {
    for (const { photo, row } of members) {
      if (signal.aborted) return results;
      if (row.status === status) results.push(await run(photo, row));
    }
  }
  return results;
}
