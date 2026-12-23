// The scenario file format for `app:drive` and its validator. A scenario is plain JSON: a list of steps
// that move a real mouse and keyboard, call the test-only driver's fixed methods, and take frames.
// There is deliberately no step that evaluates code or calls the automation bridge: an agent that needs
// that writes its own script against `scripts/drive/lib`.
import { DRIVER_ANCHORS } from '@/driver/driverAnchors';
import { isRecord } from '@/lib/guards';
import { STORED_RUN_ENDINGS, STORED_RUN_KINDS, type StoredRunEnding, type StoredRunKind } from '../page/storedRuns';
import { DRIVE_FAULTS, DRIVE_LIMITS, type DriveFault, type DriveLimits } from './faults';
import { parseAllowHost } from './guards';

export const SCENARIO_SCHEMA = 'drive-scenario-v1';

export type PhotoFraction = readonly [number, number];

/** Where a pointer step goes: exactly one of an anchor, a fraction of the open photo, or an accessible role and name. */
export interface DriveTarget {
  readonly anchor?: string;
  readonly photo?: PhotoFraction;
  readonly role?: string;
  readonly name?: string;
  /** With role + name: false matches a case-insensitive part of the name (for names that carry live counts). Default true. */
  readonly exact?: boolean;
}

export type SeedStep =
  | { readonly step: 'seed'; readonly seed: 'sampleProject' }
  | { readonly step: 'seed'; readonly seed: 'project'; readonly name: string; readonly files: 'sample' | readonly string[]; readonly colorLabel?: string }
  | { readonly step: 'seed'; readonly seed: 'storedRun'; readonly kind: StoredRunKind; readonly ending: StoredRunEnding }
  | { readonly step: 'seed'; readonly seed: 'openImage'; readonly file: string; readonly as?: 'document' | 'layer' };

export type DriveStep =
  | SeedStep
  | { readonly step: 'goto'; readonly screen: 'hub' | 'projects' | 'project' | 'editor'; readonly workspace?: 'simple' | 'pro'; readonly ask?: 'open' | 'closed'; readonly openPhoto?: boolean }
  | { readonly step: 'idle'; readonly quietMs?: number; readonly timeoutMs?: number; readonly models?: readonly string[] }
  | { readonly step: 'still'; readonly caret?: boolean; readonly scrollbars?: boolean; readonly off?: boolean }
  | { readonly step: 'clearToasts' }
  | ({ readonly step: 'click'; readonly double?: boolean; readonly ms?: number; readonly timeoutMs?: number } & DriveTarget)
  | { readonly step: 'clickAgain' }
  | ({ readonly step: 'hover'; readonly ms?: number; readonly timeoutMs?: number } & DriveTarget)
  | { readonly step: 'type'; readonly text: string; readonly perCharMs?: number }
  | { readonly step: 'key'; readonly key: string }
  | { readonly step: 'drag'; readonly photo: readonly PhotoFraction[]; readonly ms?: number }
  | { readonly step: 'folder'; readonly name: string; readonly files: readonly string[] }
  | { readonly step: 'fault'; readonly fault: DriveFault; readonly off?: boolean }
  | { readonly step: 'reload' }
  | { readonly step: 'probe'; readonly name: string }
  | { readonly step: 'views'; readonly name: string }
  | { readonly step: 'wait'; readonly anchor?: string; readonly text?: string; readonly state?: 'present' | 'absent'; readonly timeoutMs?: number }
  | { readonly step: 'shot'; readonly name: string; readonly anchor?: string }
  | { readonly step: 'record'; readonly action: 'start' | 'stop' }
  | { readonly step: 'mark'; readonly label: string }
  | { readonly step: 'pause'; readonly ms: number };

export type DriveStepKind = DriveStep['step'];

export interface DriveScenario {
  readonly name: string;
  readonly description: string;
  /** Exact hosts outside this machine the app may reach, such as a model host; every other one is blocked. */
  readonly allowHosts?: readonly string[];
  /** `stand-in`: starts the scripted engine (scripts/standin) and opens the app connected to it. Needs `--serve dev`. */
  readonly engine?: 'stand-in';
  /** Lower size limits, in bytes, for the whole take, so a small sample can go over one. Needs a dev server. */
  readonly limits?: DriveLimits;
  readonly steps: readonly DriveStep[];
}

const STEP_KEYS: Readonly<Record<DriveStepKind, readonly string[]>> = {
  seed: ['seed', 'name', 'files', 'colorLabel', 'file', 'as', 'kind', 'ending'],
  goto: ['screen', 'workspace', 'ask', 'openPhoto'],
  idle: ['quietMs', 'timeoutMs', 'models'],
  still: ['caret', 'scrollbars', 'off'],
  clearToasts: [],
  click: ['anchor', 'photo', 'role', 'name', 'exact', 'double', 'ms', 'timeoutMs'],
  clickAgain: [],
  hover: ['anchor', 'photo', 'role', 'name', 'exact', 'ms', 'timeoutMs'],
  type: ['text', 'perCharMs'],
  key: ['key'],
  drag: ['photo', 'ms'],
  folder: ['name', 'files'],
  fault: ['fault', 'off'],
  reload: [],
  probe: ['name'],
  views: ['name'],
  wait: ['anchor', 'text', 'state', 'timeoutMs'],
  shot: ['name', 'anchor'],
  record: ['action'],
  mark: ['label'],
  pause: ['ms'],
};

export const DRIVE_STEP_KINDS = Object.keys(STEP_KEYS) as DriveStepKind[];

/** A seed file: a committed synthetic sample, by name. Nothing else can be read by a scenario. */
export const SAMPLE_FILE = /^samples\/[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpe?g|webp)$/u;
const SHOT_NAME = /^[a-z0-9][a-z0-9-]{0,47}$/u;
const FOLDER_NAME = /^[A-Za-z0-9][A-Za-z0-9 -]*$/u;
const KEY = /^(?:[A-Z][A-Za-z]*\+)*(?:[A-Za-z0-9]|F[0-9]{1,2}|[A-Z][A-Za-z]+|[-=[\];',./`\\])$/u;
const ROLES = new Set(['button', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'checkbox', 'radio', 'switch', 'link', 'option', 'textbox', 'combobox', 'slider', 'treeitem', 'heading', 'dialog', 'region', 'listbox', 'img']);
const COLOR_LABELS = new Set(['none', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'gray']);
const MAX_STEPS = 400;
const MAX_MS = 600_000;

class ScenarioError extends Error {}

function fail(where: string, message: string): never {
  throw new ScenarioError(`${where}: ${message}`);
}

function str(value: unknown, where: string, max = 200): string {
  if (typeof value !== 'string' || value.trim() === '' || value.length > max) fail(where, `needs a non-empty string of at most ${max.toString()} characters`);
  return value;
}

function optMs(value: unknown, where: string, max = MAX_MS): void {
  if (value === undefined) return;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max) fail(where, `needs a number of milliseconds from 0 to ${max.toString()}`);
}

function optBool(value: unknown, where: string): void {
  if (value !== undefined && typeof value !== 'boolean') fail(where, 'needs true or false');
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], where: string, optional = false): void {
  if (optional && value === undefined) return;
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) fail(where, `needs one of ${allowed.join(', ')}`);
}

function fraction(value: unknown, where: string): void {
  if (!Array.isArray(value) || value.length !== 2 || !value.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1)) {
    fail(where, 'needs [fx, fy] with each between 0 and 1');
  }
}

function anchor(value: unknown, where: string, anchors: ReadonlySet<string>): void {
  const id = str(value, where, 80);
  if (!anchors.has(id)) fail(where, `unknown anchor "${id}" (see src/driver/driverAnchors.ts)`);
}

function sampleFile(value: unknown, where: string): void {
  const file = str(value, where);
  if (!SAMPLE_FILE.test(file) || file.includes('..')) fail(where, `"${file}" is not a committed sample (samples/<name>.png|jpg|webp)`);
}

function target(raw: Record<string, unknown>, where: string, anchors: ReadonlySet<string>): void {
  const byAnchor = raw.anchor !== undefined;
  const byPhoto = raw.photo !== undefined;
  const byRole = raw.role !== undefined || raw.name !== undefined;
  if (Number(byAnchor) + Number(byPhoto) + Number(byRole) !== 1) fail(where, 'needs exactly one of anchor, photo, or role + name');
  if (byAnchor) anchor(raw.anchor, `${where}.anchor`, anchors);
  if (byPhoto) fraction(raw.photo, `${where}.photo`);
  if (byRole) {
    const role = str(raw.role, `${where}.role`, 40);
    if (!ROLES.has(role)) fail(`${where}.role`, `unknown role "${role}"`);
    str(raw.name, `${where}.name`, 120);
  }
  if (raw.exact !== undefined && !byRole) fail(`${where}.exact`, 'applies to role + name only');
  optBool(raw.exact, `${where}.exact`);
}

function validateStep(raw: unknown, where: string, anchors: ReadonlySet<string>): DriveStep {
  if (!isRecord(raw)) fail(where, 'needs an object');
  const kind = raw.step;
  if (typeof kind !== 'string' || !Object.prototype.hasOwnProperty.call(STEP_KEYS, kind)) {
    fail(where, `unknown step ${JSON.stringify(kind)}; steps: ${DRIVE_STEP_KINDS.join(', ')}`);
  }
  const allowed = new Set(['step', ...STEP_KEYS[kind as DriveStepKind]]);
  for (const key of Object.keys(raw)) if (!allowed.has(key)) fail(where, `unknown key "${key}" for step ${kind}`);
  switch (kind as DriveStepKind) {
    case 'seed': {
      oneOf(raw.seed, ['sampleProject', 'project', 'openImage', 'storedRun'], `${where}.seed`);
      const keys = { sampleProject: [], project: ['name', 'files', 'colorLabel'], openImage: ['file', 'as'], storedRun: ['kind', 'ending'] }[raw.seed as 'project'];
      for (const key of ['name', 'files', 'colorLabel', 'file', 'as', 'kind', 'ending']) {
        if (raw[key] !== undefined && !(keys as readonly string[]).includes(key)) fail(where, `"${key}" does not apply to seed ${String(raw.seed)}`);
      }
      if (raw.seed === 'project') {
        str(raw.name, `${where}.name`, 120);
        if (raw.files !== 'sample') {
          if (!Array.isArray(raw.files) || raw.files.length === 0 || raw.files.length > 200) fail(`${where}.files`, 'needs "sample" or 1 to 200 sample files');
          raw.files.forEach((file, index) => sampleFile(file, `${where}.files[${index.toString()}]`));
        }
        if (raw.colorLabel !== undefined && !COLOR_LABELS.has(String(raw.colorLabel))) fail(`${where}.colorLabel`, `needs one of ${[...COLOR_LABELS].join(', ')}`);
      }
      if (raw.seed === 'storedRun') {
        oneOf(raw.kind, STORED_RUN_KINDS, `${where}.kind`);
        oneOf(raw.ending, STORED_RUN_ENDINGS, `${where}.ending`);
      }
      if (raw.seed === 'openImage') {
        sampleFile(raw.file, `${where}.file`);
        oneOf(raw.as, ['document', 'layer'], `${where}.as`, true);
      }
      break;
    }
    case 'goto':
      oneOf(raw.screen, ['hub', 'projects', 'project', 'editor'], `${where}.screen`);
      oneOf(raw.workspace, ['simple', 'pro'], `${where}.workspace`, true);
      oneOf(raw.ask, ['open', 'closed'], `${where}.ask`, true);
      optBool(raw.openPhoto, `${where}.openPhoto`);
      if (raw.openPhoto === true && raw.screen !== 'editor') fail(`${where}.openPhoto`, 'applies to the editor screen only');
      break;
    case 'idle':
      optMs(raw.quietMs, `${where}.quietMs`, 10_000);
      optMs(raw.timeoutMs, `${where}.timeoutMs`);
      if (raw.models !== undefined && (!Array.isArray(raw.models) || !raw.models.every((m) => typeof m === 'string' && m !== ''))) fail(`${where}.models`, 'needs a list of model ids');
      break;
    case 'still':
      optBool(raw.caret, `${where}.caret`);
      optBool(raw.scrollbars, `${where}.scrollbars`);
      optBool(raw.off, `${where}.off`);
      break;
    case 'clearToasts':
    case 'clickAgain':
      break;
    case 'click':
    case 'hover':
      target(raw, where, anchors);
      optMs(raw.ms, `${where}.ms`, 10_000);
      optMs(raw.timeoutMs, `${where}.timeoutMs`);
      optBool(raw.double, `${where}.double`);
      break;
    case 'type':
      str(raw.text, `${where}.text`, 2000);
      optMs(raw.perCharMs, `${where}.perCharMs`, 2000);
      break;
    case 'key': {
      const key = str(raw.key, `${where}.key`, 60);
      if (!KEY.test(key)) fail(`${where}.key`, `"${key}" is not a key name like Enter, Escape, ArrowLeft, t or Meta+a`);
      break;
    }
    case 'drag':
      if (!Array.isArray(raw.photo) || raw.photo.length < 2 || raw.photo.length > 200) fail(`${where}.photo`, 'needs 2 to 200 [fx, fy] points');
      raw.photo.forEach((point, index) => fraction(point, `${where}.photo[${index.toString()}]`));
      optMs(raw.ms, `${where}.ms`, 30_000);
      break;
    case 'folder':
      if (!FOLDER_NAME.test(str(raw.name, `${where}.name`, 60))) fail(`${where}.name`, 'needs letters, digits, spaces and dashes');
      if (!Array.isArray(raw.files) || raw.files.length === 0 || raw.files.length > 200) fail(`${where}.files`, 'needs 1 to 200 sample files');
      raw.files.forEach((file, index) => sampleFile(file, `${where}.files[${index.toString()}]`));
      break;
    case 'fault':
      oneOf(raw.fault, DRIVE_FAULTS, `${where}.fault`);
      optBool(raw.off, `${where}.off`);
      break;
    case 'reload':
      break;
    case 'probe':
    case 'views':
      if (!SHOT_NAME.test(str(raw.name, `${where}.name`, 48))) fail(`${where}.name`, 'needs lower-case letters, digits and dashes');
      break;
    case 'wait':
      if ((raw.anchor === undefined) === (raw.text === undefined)) fail(where, 'needs exactly one of anchor or text');
      if (raw.anchor !== undefined) anchor(raw.anchor, `${where}.anchor`, anchors);
      else str(raw.text, `${where}.text`);
      oneOf(raw.state, ['present', 'absent'], `${where}.state`, true);
      optMs(raw.timeoutMs, `${where}.timeoutMs`);
      break;
    case 'shot': {
      const name = str(raw.name, `${where}.name`, 48);
      if (!SHOT_NAME.test(name)) fail(`${where}.name`, 'needs lower-case letters, digits and dashes');
      if (raw.anchor !== undefined) anchor(raw.anchor, `${where}.anchor`, anchors);
      break;
    }
    case 'record':
      oneOf(raw.action, ['start', 'stop'], `${where}.action`);
      break;
    case 'mark':
      str(raw.label, `${where}.label`, 80);
      break;
    case 'pause':
      if (raw.ms === undefined) fail(`${where}.ms`, 'is required');
      optMs(raw.ms, `${where}.ms`, 10_000);
      break;
  }
  return raw as unknown as DriveStep;
}

/** The anchor names a scenario may use: the driver's catalogue. */
export function knownAnchors(): ReadonlySet<string> {
  return new Set(Object.keys(DRIVER_ANCHORS));
}

/**
 * Validates a parsed scenario and returns it typed. Throws with the first problem's location
 * (`steps[3].anchor: unknown anchor ...`). Also checks that recordings are started before they stop.
 */
export function validateScenario(raw: unknown, anchors: ReadonlySet<string> = knownAnchors()): DriveScenario {
  if (!isRecord(raw)) fail('scenario', 'needs a JSON object');
  if (raw.allowNetwork !== undefined) fail('scenario.allowNetwork', 'was replaced by "allowHosts", a list of exact host names');
  for (const key of Object.keys(raw)) {
    if (!['$schema', 'name', 'description', 'allowHosts', 'engine', 'limits', 'steps'].includes(key)) fail('scenario', `unknown key "${key}"`);
  }
  if (raw.$schema !== undefined && raw.$schema !== SCENARIO_SCHEMA) fail('scenario.$schema', `needs "${SCENARIO_SCHEMA}"`);
  const name = str(raw.name, 'scenario.name', 60);
  if (!SHOT_NAME.test(name)) fail('scenario.name', 'needs lower-case letters, digits and dashes');
  str(raw.description, 'scenario.description', 400);
  if (raw.allowHosts !== undefined) {
    if (!Array.isArray(raw.allowHosts) || raw.allowHosts.length > 20) fail('scenario.allowHosts', 'needs a list of at most 20 host names');
    raw.allowHosts.forEach((host, index) => {
      const where = `scenario.allowHosts[${index.toString()}]`;
      if (parseAllowHost(str(host, where, 253), where) !== host) fail(where, 'needs lower-case letters');
    });
  }
  oneOf(raw.engine, ['stand-in'], 'scenario.engine', true);
  if (raw.limits !== undefined) {
    if (!isRecord(raw.limits)) fail('scenario.limits', 'needs an object of limit names and bytes');
    for (const [limit, bytes] of Object.entries(raw.limits)) {
      if (!Object.prototype.hasOwnProperty.call(DRIVE_LIMITS, limit)) fail('scenario.limits', `unknown limit "${limit}"; limits: ${Object.keys(DRIVE_LIMITS).join(', ')}`);
      if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 1) fail(`scenario.limits.${limit}`, 'needs a whole number of bytes');
    }
  }
  if (!Array.isArray(raw.steps) || raw.steps.length === 0 || raw.steps.length > MAX_STEPS) fail('scenario.steps', `needs 1 to ${MAX_STEPS.toString()} steps`);
  const steps = raw.steps.map((step, index) => validateStep(step, `steps[${index.toString()}]`, anchors));
  let recording = false;
  steps.forEach((step, index) => {
    if (step.step !== 'record') return;
    if (step.action === 'start' && recording) fail(`steps[${index.toString()}]`, 'a recording is already running');
    if (step.action === 'stop' && !recording) fail(`steps[${index.toString()}]`, 'no recording to stop');
    recording = step.action === 'start';
  });
  return raw as unknown as DriveScenario;
}

/** Parses scenario JSON text; `source` names the file in errors. */
export function parseScenario(text: string, source: string, anchors?: ReadonlySet<string>): DriveScenario {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`${source}: not JSON (${error instanceof Error ? error.message : String(error)})`);
  }
  try {
    return validateScenario(parsed, anchors);
  } catch (error) {
    throw new Error(`${source}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
