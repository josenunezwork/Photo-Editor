/**
 * `seedHeldRun`: a project of stand-in pictures, a saved look, and one finished run of that look in which `held` photos
 * were held for one shared reason, each with its hold note. Loaded into a dev-server page with
 * `await import('/scripts/standin/pageSeed.ts')`, so every write goes through the page's own stores and functions.
 *
 * Real run, not the fallback. The look is the same recipe Apply runs, saved with `saveProjectRecipeMethod` on a proof
 * of three or more real sample trials, and the run is a real on-device run of it: the submission comes from
 * `projectMethodRunSubmission` (as Apply builds it) and the page's published job coordinator executes it, so the skipped
 * items and their notes are written by the executor itself. Nothing here writes a job row, an item or a note by hand.
 * The holds come from the runner's own size rule: the `too-small` pictures would need more enlargement than the look
 * allows. `seed.test.ts` runs this same function with an unmocked runner on fake IndexedDB and checks that the repeat
 * offer then names exactly `held - 1` photos; that test is what settles that no hand-written fallback is needed.
 *
 * Two things differ from a person's Apply, on purpose:
 * - The run is on-device only (`browserOnly`), as an on-device look's run is. Otherwise a paired engine could be asked
 *   to separate the product, and the scripted run counts every engine request.
 * - The look needs the product told apart from its backdrop, so Apply would first ask about the on-device object model.
 *   The seed calls the functions below that question. The plain backdrops are answered without the model.
 *
 * Page only: `seedHeldRun` needs the driver (`window.__gimpshopDriver`, dev builds) and a published job coordinator.
 * A production build serves no `/scripts/` URL, so the seed cannot exist there.
 */
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { listProjectMethods, saveProjectRecipeMethod } from '@/lib/automation/generalImage/methodLibrary';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import {
  acceptMethodSampleTrial, createMethodSampleProof, methodSampleWitness, runMethodSampleTrial,
  type MethodProofContext, type MethodSampleProof, type MethodSampleTrial, type MethodSampleWitness,
} from '@/lib/automation/generalImage/methodSampleProof';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { ContextHoldReason, ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import type { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { AutomationJobSubmission } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { projectMethodRunSubmission } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import {
  STANDIN_PICTURE_LIMIT, decodeStandInIndex, drawStandInPicture, encodeStandInJpeg, type StandInPicture,
} from './pictures';

/** The look frames each product into a square this many pixels on a side. */
export const SEED_LOOK_EDGE = 160;
/** A look's proof needs three sample trials. */
export const SEED_MIN_READY = 3;
/** The repeat offer needs at least one other photo held for the same reason. */
export const SEED_MIN_HELD = 2;
const RUN_TIMEOUT_MS = 180_000;
const POLL_MS = 250;

export interface SeedHeldRunOptions {
  /** Photos the run holds as too small. At least 2. */
  readonly held: number;
  /** Photos the run finishes; the look is proved on them. At least 3. */
  readonly ready: number;
  /** Project name; defaults to "Stand-in held run". */
  readonly name?: string;
}

export interface SeedHeldRunResult {
  /** Always `real-run`: the run was executed, never written by hand. Reports print it. */
  readonly mode: 'real-run';
  readonly projectId: string;
  readonly jobId: string;
  readonly lookId: string;
  /** Held photos, in run order. */
  readonly heldRefIds: readonly string[];
  /** Finished photos, in run order. */
  readonly readyRefIds: readonly string[];
  /** The one hold reason every held photo's note records. */
  readonly reason: ContextHoldReason;
  /** Stand-in index of each photo, by ref id; the stand-in engine reads the same index from the pixels it is sent. */
  readonly pictureIndex: Readonly<Record<string, number>>;
}

/** Where the seed reads and writes. The page's own stores in `seedHeldRun`; fake IndexedDB in the test. */
export interface SeedHeldRunPorts {
  readonly encode: (picture: StandInPicture) => Promise<Uint8Array>;
  /** Makes the project from these JPEG files and resolves once every photo is in it. */
  readonly createProject: (name: string, files: readonly { readonly name: string; readonly bytes: Uint8Array }[]) => Promise<LibraryProject>;
  readonly readSource: (project: LibraryProject, refId: string) => Promise<LocalMethodSource>;
  /** Submits the run and resolves with its job id once the run has finished. */
  readonly runLook: (submission: AutomationJobSubmission) => Promise<string>;
  readonly database: Pick<AutomationJobsDatabase, 'listItems'>;
  readonly readNotes: (projectId: string, jobId: string) => readonly ContextNoteV1[];
}

function checkOptions({ held, ready }: SeedHeldRunOptions): void {
  if (!Number.isSafeInteger(held) || held < SEED_MIN_HELD) throw new RangeError(`seedHeldRun needs held >= ${SEED_MIN_HELD.toString()}; got ${String(held)}.`);
  if (!Number.isSafeInteger(ready) || ready < SEED_MIN_READY) throw new RangeError(`seedHeldRun needs ready >= ${SEED_MIN_READY.toString()} (a look is proved on three samples); got ${String(ready)}.`);
  if (held + ready > STANDIN_PICTURE_LIMIT) throw new RangeError(`seedHeldRun draws at most ${STANDIN_PICTURE_LIMIT.toString()} pictures.`);
}

/**
 * Proves the look on the ready photos exactly as the Looks dialog's Try on Samples does: a witness per photo, one
 * runner trial each, every trial accepted, then the proof. Throws when a ready picture does not pass.
 */
async function proveLook(version: GeneralImageMethodVersion, sources: readonly { readonly refId: string; readonly source: LocalMethodSource }[]) {
  const samples: MethodSampleWitness[] = [];
  for (const { refId, source } of sources) {
    const witness = await methodSampleWitness(refId, source);
    if (!witness) throw new Error(`seedHeldRun: no sample witness for ${refId}.`);
    samples.push(witness);
  }
  const context: MethodProofContext = { version, parameters: {}, samples };
  const trials: MethodSampleTrial[] = [];
  for (const [index, { refId, source }] of sources.entries()) {
    const trial = await runMethodSampleTrial(version, samples[index]!, source);
    if (!trial || !await acceptMethodSampleTrial(trial)) {
      throw new Error(`seedHeldRun: the look did not pass on ready photo ${refId} (${JSON.stringify(trial?.result.status ?? null)}).`);
    }
    trials.push(trial);
  }
  const proof = await createMethodSampleProof(context, trials);
  if (!proof) throw new Error('seedHeldRun: the sample proof was refused.');
  return { context, proof };
}

/** Saves the proved look and reads it back as Apply reads a saved look. */
async function saveLook(projectId: string, context: MethodProofContext, proof: MethodSampleProof) {
  const before = await listProjectMethods(projectId);
  if (before.status !== 'ready') throw new Error(`seedHeldRun: the project's looks are ${before.status}.`);
  const saved = await saveProjectRecipeMethod(projectId, before.fence, context, proof, () => true);
  if (saved.status !== 'saved') throw new Error(`seedHeldRun: saving the look returned ${saved.status}.`);
  const after = await listProjectMethods(projectId);
  if (after.status !== 'ready') throw new Error(`seedHeldRun: the saved look reads back as ${after.status}.`);
  const version = after.methods.find(method => method.methodId === context.version.methodId && method.contentDigest === context.version.contentDigest);
  const stored = after.evidence.find(row => row.methodId === context.version.methodId && row.contentDigest === context.version.contentDigest);
  if (!version || !stored?.summary.sampleProof) throw new Error('seedHeldRun: the saved look is missing after Save.');
  return { version, proof: stored.summary.sampleProof };
}

/**
 * A project of `count` pictures the seed look finishes, and the submission Apply would send for that look over all of
 * them: the drive seed's stored look runs (scripts/drive/page/storedRuns.ts) start here.
 */
export async function provenLookSubmission(name: string, count: number, given?: SeedHeldRunPorts): Promise<{ readonly project: LibraryProject; readonly submission: AutomationJobSubmission }> {
  const ports = given ?? await pagePorts();
  const pictures = Array.from({ length: count }, (_, index) => drawStandInPicture(index, 'fits'));
  const project = await ports.createProject(name, await Promise.all(pictures.map(async picture => ({ name: picture.name, bytes: await ports.encode(picture) }))));
  const refIds = project.documents.map(ref => ref.id);
  const samples = await Promise.all(refIds.slice(0, SEED_MIN_READY).map(async refId => ({ refId, source: await ports.readSource(project, refId) })));
  const { context, proof: issued } = await proveLook(await sampleTestVersion(SEED_LOOK_EDGE), samples);
  const { version, proof } = await saveLook(project.id, context, issued);
  const { submission } = await projectMethodRunSubmission(project, version, proof, refIds, ports.readSource, undefined,
    { browserOnly: true, reviewDrafts: true });
  return { project, submission };
}

/** The seed against any stores; `seedHeldRun` binds the page's. Exported for the test. */
export async function seedHeldRunWith(ports: SeedHeldRunPorts, options: SeedHeldRunOptions): Promise<SeedHeldRunResult> {
  checkOptions(options);
  const { held, ready } = options;
  // Ready pictures first, then the held ones: run order is file order, and the offer is read from the run's order.
  const pictures = Array.from({ length: ready + held }, (_, index) => drawStandInPicture(index, index < ready ? 'fits' : 'too-small'));
  const files = await Promise.all(pictures.map(async picture => ({ name: picture.name, bytes: await ports.encode(picture) })));
  const project = await ports.createProject(options.name ?? 'Stand-in held run', files);

  // Which photo is which, read from the stored pixels rather than from titles: the same decode the stand-in engine runs.
  const pictureIndex: Record<string, number> = {};
  const sources = new Map<string, LocalMethodSource>();
  for (const ref of project.documents) {
    const source = await ports.readSource(project, ref.id);
    const index = decodeStandInIndex(source.rgba, source.width, source.height);
    if (index === null || index >= pictures.length) throw new Error(`seedHeldRun: photo ${ref.id} does not decode as a stand-in picture.`);
    pictureIndex[ref.id] = index;
    sources.set(ref.id, source);
  }
  if (new Set(Object.values(pictureIndex)).size !== pictures.length || project.documents.length !== pictures.length) {
    throw new Error(`seedHeldRun: the project has ${project.documents.length.toString()} photos for ${pictures.length.toString()} pictures.`);
  }
  const refIds = project.documents.map(ref => ref.id);
  const expectedReady = refIds.filter(id => pictures[pictureIndex[id]!]!.kind === 'fits');

  const drafted = await sampleTestVersion(SEED_LOOK_EDGE);
  const { context, proof: issued } = await proveLook(drafted, expectedReady.slice(0, SEED_MIN_READY).map(refId => ({ refId, source: sources.get(refId)! })));
  const { version, proof } = await saveLook(project.id, context, issued);

  const { submission } = await projectMethodRunSubmission(project, version, proof, refIds, ports.readSource, undefined,
    { browserOnly: true, reviewDrafts: true });
  const jobId = await ports.runLook(submission);

  const { items } = await ports.database.listItems(jobId);
  const heldRefIds = items.filter(item => item.status === 'skipped').map(item => item.documentRefId);
  const readyRefIds = items.filter(item => item.status === 'succeeded').map(item => item.documentRefId);
  const expectedHeld = refIds.filter(id => pictures[pictureIndex[id]!]!.kind === 'too-small');
  if (heldRefIds.join() !== expectedHeld.join() || readyRefIds.join() !== expectedReady.join()) {
    throw new Error(`seedHeldRun: the run held ${heldRefIds.length.toString()} and finished ${readyRefIds.length.toString()}; expected ${held.toString()} and ${ready.toString()}. `
      + `Items: ${JSON.stringify(items.map(item => [item.ordinal, item.status, item.skipReason ?? null]))}`);
  }
  const notes = ports.readNotes(project.id, jobId);
  const reasons = new Set(notes.map(note => note.holdReason));
  const noted = new Set(notes.map(note => refIds[note.ordinal]));
  if (notes.length !== held || reasons.size !== 1 || expectedHeld.some(id => !noted.has(id))) {
    throw new Error(`seedHeldRun: the run left ${notes.length.toString()} hold notes with reasons ${JSON.stringify([...reasons])}; expected ${held.toString()} with one reason.`);
  }
  return { mode: 'real-run', projectId: project.id, jobId, lookId: version.methodId, heldRefIds, readyRefIds, reason: [...reasons][0]!, pictureIndex };
}

/** Resolves once `read` returns a value, polling; throws with `what` after `timeoutMs`. */
async function until<T>(read: () => T | null | undefined | Promise<T | null | undefined>, what: string, timeoutMs = RUN_TIMEOUT_MS): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value !== null && value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`seedHeldRun timed out after ${timeoutMs.toString()} ms waiting for ${what}.`);
    await new Promise(resolve => setTimeout(resolve, POLL_MS));
  }
}

interface PageDriverSeed {
  readonly seed: {
    project(p: { name: string; files: readonly { name: string; type: string; bytes: Uint8Array }[] }): Promise<{ projectId: string }>;
  };
}

/** The page's own stores, loaded on call so the test never loads the page's state modules. */
async function pagePorts(): Promise<SeedHeldRunPorts> {
  const driver = (globalThis as { __gimpshopDriver?: PageDriverSeed }).__gimpshopDriver;
  if (!driver) throw new Error('seedHeldRun needs the page driver: a dev build, or VITE_GIMPSHOP_DRIVER=true.');
  const [{ useLibraryStore }, { publishedAutomationJobCoordinator }, { automationJobsDatabase }, { readProjectMethodSource },
    { readContextNotes }, { isTerminalAutomationJob }] = await Promise.all([
    import('@/state/libraryStore'),
    import('@/automationRuntime/automationJobCoordinatorStore'),
    import('@/lib/automation/project/jobs/database'),
    import('@/lib/automation/project/jobs/projectMethodSourceReader'),
    import('@/lib/automation/project/context/contextNotesStore'),
    import('@/lib/automation/project/jobs/types'),
  ]);
  return {
    encode: picture => encodeStandInJpeg(picture),
    async createProject(name, files) {
      const { projectId } = await driver.seed.project({ name, files: files.map(file => ({ name: file.name, type: 'image/jpeg', bytes: file.bytes })) });
      // The drop names the project first and imports its photos after; wait for all of them.
      return until(() => useLibraryStore.getState().projects.find(project => project.id === projectId && project.documents.length === files.length),
        `the ${files.length.toString()} photos of project ${projectId}`);
    },
    // Stored snapshots need no file permission; a prompt here would mean the drop kept a file link instead.
    readSource: (project, refId) => readProjectMethodSource(project, refId, { ensureReadPermission: async () => false }),
    async runLook(submission) {
      const coordinator = await until(() => publishedAutomationJobCoordinator(), 'the job coordinator (the automation root loads after boot)');
      const submitted = await coordinator.submitProjectMethod(submission);
      if (submitted.status === 'conflict') throw new Error('seedHeldRun: the run was refused as a conflict.');
      const jobId = submitted.job.id;
      await until(async () => {
        const { job } = await automationJobsDatabase.load(jobId);
        return job && isTerminalAutomationJob(job.status) ? job : null;
      }, `run ${jobId} to finish`);
      return jobId;
    },
    database: automationJobsDatabase,
    readNotes: (projectId, jobId) => readContextNotes(projectId).jobs.find(entry => entry.jobId === jobId)?.notes ?? [],
  };
}

/** Seeds the held run in this page. See the file comment for what is real and what differs from a person's Apply. */
export async function seedHeldRun(options: SeedHeldRunOptions): Promise<SeedHeldRunResult> {
  checkOptions(options);
  return seedHeldRunWith(await pagePorts(), options);
}
