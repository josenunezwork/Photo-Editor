import { COLOR_RANGE_CRITERION_OPTIONS, COLOR_RANGE_MODE_OPTIONS } from '@/lib/color/colorRange';
import { isRecord } from '@/lib/guards';
// Derived, not hand-copied: see the comment on `photoActionCommandParameters`. The module it comes
// from holds descriptors only — no filter algorithms — so this does not pull the pixel-op graph in.
//
// IMP58 removed an `eslint-disable-next-line no-restricted-imports` that used to sit here. It was a
// real, argued exception while the descriptor table lived at `@/ui/canvas/pixelOps/`: this file is
// the one place in `src/lib` that reached up into the UI, against AGENTS.md's UI-neutrality rule.
// The table moved down to `src/lib/`, so the edge is gone and the suppression with it. That matters
// beyond tidiness — with no disable left anywhere, `no-restricted-imports` now fails closed across
// `lib`/`engine`/`model`/`tools`, so the inversion cannot quietly come back the way it arrived.
import { photoActionCommandParameters } from '@/lib/wholeLayerFilterParams';

export type EditorCommandSideEffect = 'destructive' | 'external' | 'read' | 'reversible-edit' | 'view';

/**
 * Whether a command's side-effect class was declared at its definition site or
 * guessed from its English menu title.
 *
 * Not part of the wire contract — it never reaches `AutomationEditorCommand`.
 * It exists so a test can assert the invariant that matters: no command may
 * reach a confirmation-requiring class by inference alone, because inference
 * reads a label and a label can be renamed.
 */
export type EditorCommandSideEffectSource = 'declared' | 'inferred';

export interface EditorCommandAutomationMeta {
  id: string;
  requiresConfirmation: boolean;
  requiresInput: boolean;
  sideEffect: EditorCommandSideEffect;
  sideEffectSource: EditorCommandSideEffectSource;
}

/**
 * The confirmation ladder, as a closed exhaustive switch rather than a boolean
 * expression: adding a side-effect class must not compile until someone has
 * decided, in this one place, whether an agent may run it unconfirmed.
 */
function editorCommandSideEffectRequiresConfirmation(sideEffect: EditorCommandSideEffect): boolean {
  switch (sideEffect) {
    // Data loss, or an effect the user sees outside the editor (clipboard,
    // downloads, the file system). An agent must preview, then set `confirmed`.
    case 'destructive':
    case 'external':
      return true;
    // Contained in the editor and either undoable or camera-only.
    case 'read':
    case 'reversible-edit':
    case 'view':
      return false;
  }
}

/**
 * The closed scalar vocabulary a command may accept through automation.
 *
 * Deliberately narrow: bounded numbers, closed enums, booleans, and canonical
 * `#rrggbb`. No arrays, no free text, no seeds, no paths, and no identifiers —
 * a parameter answers *what*, never *may I*, and never *where*.
 */
export type EditorCommandParamSpec =
  | { readonly kind: 'boolean'; readonly name: string }
  /** Canonical lowercase `#rrggbb`. Shorthand and uppercase are refused, not repaired. */
  | { readonly kind: 'color'; readonly name: string }
  | { readonly kind: 'enum'; readonly name: string; readonly options: readonly string[] }
  | { readonly kind: 'number'; readonly integer: boolean; readonly max: number; readonly min: number; readonly name: string };

export type EditorCommandParamValue = boolean | number | string;
export type EditorCommandParameters = Readonly<Record<string, EditorCommandParamValue>>;

/** Invocation alone proves no result; only witnessed work receives a success outcome. */
export const EDITOR_COMMAND_OUTCOMES_V1 = ['completed', 'invoked', 'opened-ui', 'unverified'] as const;
export type EditorCommandOutcomeV1 = typeof EDITOR_COMMAND_OUTCOMES_V1[number];

/**
 * Every refusal an editor-command run can produce, as a closed union.
 *
 * `errors` keeps its human-readable strings for the existing callers; this is
 * the machine-readable half, so an automation caller never has to pattern-match
 * English to learn why a run was refused.
 *
 * The `run-` members are the ones a *parameter-completed* command can still hit
 * after the prepare ladder has passed — the editor state the parameters could
 * not describe. They exist because a caller that sent a fully valid record and
 * got back an English sentence could not tell a refusal from a crash.
 */
export const EDITOR_COMMAND_REFUSAL_CODES_V1 = [
  'command-not-found',
  'command-disabled',
  'input-required',
  'confirmation-required',
  'params-not-declared',
  'params-not-an-object',
  'params-unknown-key',
  'params-missing',
  'params-invalid',
  'params-out-of-bounds',
  /** No document is open, so the command had nothing to act on. */
  'run-document-missing',
  /** The renderer could not be read — hidden pane, lost context, nothing composited yet. */
  'run-canvas-unavailable',
  /** The command ran and produced an empty result; the editor is unchanged. */
  'run-empty-result',
  /** The command reported a no-op without naming a more specific cause. */
  'run-no-op',
  /** The handler returned without evidence that the requested work completed. */
  'run-result-unverified',
] as const;
export type EditorCommandRefusalCodeV1 = typeof EDITOR_COMMAND_REFUSAL_CODES_V1[number];

const REFUSAL_CODES = new Set<string>(EDITOR_COMMAND_REFUSAL_CODES_V1);

/**
 * A refusal raised while the command was running rather than while it was being
 * prepared.
 *
 * It is still an `Error`, so every existing `catch` and every message surface
 * behaves exactly as before; the `code` is additive, and it is the only reason
 * this subclass exists.
 */
export class EditorCommandRefusalError extends Error {
  readonly code: EditorCommandRefusalCodeV1;
  /** The message without its machine code, for a person to read. */
  readonly reason: string;

  constructor(code: EditorCommandRefusalCodeV1, message: string) {
    super(message + ' (' + code + ')');
    this.code = code;
    this.reason = message;
    this.name = 'EditorCommandRefusalError';
  }
}

/**
 * Reads a participant's self-reported refusal code, accepting only a member of
 * the closed union. An unknown string is not repaired into the nearest match —
 * it collapses to `run-no-op`, which claims nothing.
 */
function runRefusalCode(result: unknown): EditorCommandRefusalCodeV1 {
  if (!isRecord(result)) {
    return 'run-no-op';
  }

  const descriptor = Object.getOwnPropertyDescriptor(result, 'code');
  const code = descriptor && OWN_PROPERTY.call(descriptor, 'value') ? descriptor.value : undefined;

  return typeof code === 'string' && REFUSAL_CODES.has(code)
    ? code as EditorCommandRefusalCodeV1
    : 'run-no-op';
}

export type EditorCommandParameterParseResult =
  | { readonly ok: true; readonly value: EditorCommandParameters }
  | { readonly ok: false; readonly code: EditorCommandRefusalCodeV1 };

export interface EditorCommandSource {
  /**
   * Set on a disabled command when the document is already as it would leave it ("already at the top").
   * A person sees the row disabled with its reason; an automation that repeats the command gets the result of
   * an edit that changed nothing, without the command running. Every other disabled reason refuses the run.
   */
  alreadySatisfied?: boolean;
  automation?: EditorCommandAutomationMeta;
  disabledReason?: string;
  enabled: boolean;
  group: string;
  id: string;
  keywords?: string;
  /**
   * Invoked with zero arguments for every command that does not declare a
   * parameters schema — which is all but a handful — and with a frozen,
   * fully validated record only for a parameter-completed run.
   */
  run: (parameters?: EditorCommandParameters) => unknown | Promise<unknown>;
  shortcut?: string;
  title: string;
}

export interface AutomationEditorCommand {
  disabledReason?: string;
  enabled: boolean;
  group: string;
  id: string;
  keywords?: string;
  /** Present only for a command that can be completed without opening its dialog. */
  parameters?: readonly EditorCommandParamSpec[];
  requiresConfirmation: boolean;
  requiresInput: boolean;
  shortcut?: string;
  sideEffect: EditorCommandSideEffect;
  title: string;
}

export interface AutomationEditorCommandListRequest {
  group?: string;
  includeDisabled?: boolean;
  limit?: number;
  query?: string;
}

export interface AutomationEditorCommandCatalog {
  commands: AutomationEditorCommand[];
  groups: string[];
  returned: number;
  total: number;
}

export interface AutomationEditorCommandRequest {
  id: string;
}

export interface AutomationEditorCommandRunRequest extends AutomationEditorCommandRequest {
  allowUi?: boolean;
  confirmed?: boolean;
  parameters?: unknown;
}

export interface PreparedEditorCommandExecution {
  command: EditorCommandSource | null;
  descriptor: AutomationEditorCommand | null;
  errors: string[];
  /**
   * Non-null only when the command declared a schema and the caller supplied a
   * fully valid record for it. It satisfies the *input* gate; confirmation is
   * untouched.
   */
  parameters: EditorCommandParameters | null;
  refusals: readonly EditorCommandRefusalCodeV1[];
}

export interface ExecutedEditorCommand {
  awaited: boolean;
  result: unknown;
}

export const AUTOMATION_EDITOR_COMMAND_LIST_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    query: { type: 'string', description: 'Optional title, group, or keyword search.' },
    group: { type: 'string', description: 'Optional exact command group such as Layer, View, Tools, or Presets.' },
    includeDisabled: { type: 'boolean', default: true },
    limit: { type: 'integer', minimum: 1, maximum: 500, default: 60 },
  },
} as const;

export const AUTOMATION_EDITOR_COMMAND_PREVIEW_SCHEMA = {
  type: 'object',
  required: ['id'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', minLength: 1 },
  },
} as const;

export const AUTOMATION_EDITOR_COMMAND_RUN_SCHEMA = {
  type: 'object',
  required: ['id'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', minLength: 1 },
    allowUi: { type: 'boolean', default: false, description: 'Allow a command that opens a visible dialog for human completion. Not needed when the command declares parameters and every one of them is supplied.' },
    confirmed: { type: 'boolean', default: false, description: 'Required for destructive or external side effects. Parameters never substitute for it.' },
    parameters: { type: 'object', description: 'Scalar values for a command whose preview reports a parameters schema. Every declared parameter is required, and an out-of-range value is refused rather than clamped.' },
  },
} as const;

/**
 * Derived, never hand-copied: the automation enum for a dialog-backed parameter
 * is the dialog's own option list.
 *
 * A hand-transcribed copy drifts silently in both directions — a criterion added
 * to the dialog would be refused here forever, and one removed from the dialog
 * would keep being advertised to callers while the consuming cast suppressed the
 * type error. Reading the same array makes both impossible.
 */
const COLOR_RANGE_CRITERION_VALUES: readonly string[] = Object.freeze(
  COLOR_RANGE_CRITERION_OPTIONS.map((option) => option.value),
);
const COLOR_RANGE_MODE_VALUES: readonly string[] = Object.freeze(
  COLOR_RANGE_MODE_OPTIONS.map((option) => option.value),
);

/**
 * Commands that can be completed without opening their dialog, keyed by the
 * pinned command id.
 *
 * Keyed by id rather than declared at the menu-item definition site because the
 * id is itself pinned (`editorCommandCatalogPin.ts`): a menu label can be
 * renamed, an id cannot. One closed table also means the whole set of commands
 * an automation caller may drive headlessly is auditable in one place, and the
 * default — for every other command in the catalog — remains "no".
 */
export const EDITOR_COMMAND_PARAMETERS_V1: Readonly<Record<string, readonly EditorCommandParamSpec[]>> = Object.freeze({
  // Image ▸ the 21 parameterised photo actions (IMP32), derived from the same descriptor table the
  // dialog renders from — never hand-transcribed, for the reason stated above. Giving those filters
  // a dialog made them `requiresInput`, which without these entries would mean a headless caller
  // needs `allowUi` and a human; with them, the Color Range contract applies unchanged — supply
  // every declared parameter, and an out-of-range value is refused rather than clamped.
  ...photoActionCommandParameters(),
  // Select ▸ Color Range. Bounds mirror `clampColorRangeThreshold` /
  // `clampColorRangeFeather` and the two closed option lists in
  // `src/lib/color/colorRange.ts`; here they refuse instead of clamping.
  'editor.layer.mask-feather': Object.freeze([
    Object.freeze({ kind: 'number', integer: false, max: 1000, min: 0, name: 'feather' }),
  ]),
  'editor.layer.mask-density': Object.freeze([
    Object.freeze({ kind: 'number', integer: false, max: 100, min: 0, name: 'density' }),
  ]),
  'editor.layer.mask-copy-to-layer': Object.freeze([
    Object.freeze({ kind: 'number', integer: true, max: 100000, min: 1, name: 'destinationIndex' }),
  ]),
  'editor.select.color-range': Object.freeze([
    Object.freeze({ kind: 'boolean', name: 'antialias' }),
    Object.freeze({ kind: 'color', name: 'color' }),
    Object.freeze({ kind: 'enum', name: 'criterion', options: COLOR_RANGE_CRITERION_VALUES }),
    Object.freeze({ kind: 'number', integer: true, max: 256, min: 0, name: 'feather' }),
    Object.freeze({ kind: 'enum', name: 'mode', options: COLOR_RANGE_MODE_VALUES }),
    Object.freeze({ kind: 'number', integer: true, max: 255, min: 0, name: 'threshold' }),
  ]),
} as const) as Readonly<Record<string, readonly EditorCommandParamSpec[]>>;

const OWN_PROPERTY = Object.prototype.hasOwnProperty;
const CANONICAL_HEX_COLOR = /^#[0-9a-f]{6}$/;

/** Own enumerable data properties only — never a getter, never inherited input. */
function ownDataRecord(source: unknown): Record<string, unknown> | null {
  if (source === null || typeof source !== 'object' || Array.isArray(source)) {
    return null;
  }

  const prototype = Object.getPrototypeOf(source);

  if (prototype !== Object.prototype && prototype !== null) {
    return null;
  }
  if (Object.getOwnPropertySymbols(source).length !== 0) {
    return null;
  }

  for (const key of Object.keys(source)) {
    const descriptor = Object.getOwnPropertyDescriptor(source, key);

    if (!descriptor || !descriptor.enumerable || !OWN_PROPERTY.call(descriptor, 'value')) {
      return null;
    }
  }

  return source as Record<string, unknown>;
}

function ownDataValue(source: Record<string, unknown>, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(source, key);
  return descriptor && OWN_PROPERTY.call(descriptor, 'value') ? descriptor.value : undefined;
}

/**
 * Validate a caller-supplied record against a command's declared specs.
 *
 * Every declared parameter is required and every value is checked exactly:
 * an out-of-range number is `params-out-of-bounds`, never a clamp. Clamping is
 * the dialog's job — at an automation boundary it is a silent lie about what
 * ran.
 */
export function parseEditorCommandParameters(
  specs: readonly EditorCommandParamSpec[],
  source: unknown,
): EditorCommandParameterParseResult {
  const candidate = ownDataRecord(source);

  if (!candidate) {
    return { code: 'params-not-an-object', ok: false };
  }

  const declared = new Set(specs.map((spec) => spec.name));

  for (const key of Object.keys(candidate)) {
    if (!declared.has(key)) {
      return { code: 'params-unknown-key', ok: false };
    }
  }

  const parsed: Record<string, EditorCommandParamValue> = Object.create(null) as Record<string, EditorCommandParamValue>;

  for (const spec of specs) {
    if (!OWN_PROPERTY.call(candidate, spec.name)) {
      return { code: 'params-missing', ok: false };
    }

    const raw = ownDataValue(candidate, spec.name);

    if (spec.kind === 'boolean') {
      if (typeof raw !== 'boolean') {
        return { code: 'params-invalid', ok: false };
      }

      parsed[spec.name] = raw;
      continue;
    }

    if (spec.kind === 'color') {
      if (typeof raw !== 'string' || !CANONICAL_HEX_COLOR.test(raw)) {
        return { code: 'params-invalid', ok: false };
      }

      parsed[spec.name] = raw;
      continue;
    }

    if (spec.kind === 'enum') {
      if (typeof raw !== 'string' || !spec.options.includes(raw)) {
        return { code: 'params-invalid', ok: false };
      }

      parsed[spec.name] = raw;
      continue;
    }

    if (typeof raw !== 'number' || !Number.isFinite(raw) || (spec.integer && !Number.isSafeInteger(raw))) {
      return { code: 'params-invalid', ok: false };
    }
    if (raw < spec.min || raw > spec.max) {
      return { code: 'params-out-of-bounds', ok: false };
    }

    parsed[spec.name] = raw;
  }

  return { ok: true, value: Object.freeze(parsed) };
}

/**
 * True only for a record minted by `parseEditorCommandParameters`.
 *
 * A participating command's `run` is usually also its menu item's `onSelect`,
 * and the menu primitive invokes that with a DOM `Event`. "Did I receive an
 * argument?" is therefore not a safe question for a participant to ask; "did I
 * receive a frozen, prototype-less record?" is, because nothing else in the app
 * mints one. Every participant must gate on this before reading a parameter.
 */
export function isEditorCommandParameters(value: unknown): value is EditorCommandParameters {
  return typeof value === 'object'
    && value !== null
    && Object.getPrototypeOf(value) === null
    && Object.isFrozen(value);
}

function slug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'command';
}

/**
 * Normalize a menu label into the text an id is slugged from.
 *
 * This used to be an accumulating list of eight special cases \u2014 Undo/Redo,
 * Show/Hide and Enable/Disable to Toggle, Lock/Unlock Layer, Enable/Disable
 * Layer Mask, Zen Mode, theme switch \u2014 whose only job was to stop ids churning
 * as a label flipped with editor state. Every command that needed one now
 * declares an explicit `commandId` at its definition site, which is both
 * stronger (it survives any rename, not just the flips someone anticipated) and
 * legible at the point of use. All that remains is stripping the decorative
 * check mark a checked menu item may carry.
 */
function stableCommandTitle(title: string): string {
  return title.trim().replace(/^\u2713\s+/, '');
}

/**
 * Last-resort classifier for commands that have not declared a `sideEffect`.
 *
 * Every rule here reads an English menu title, so every rule here is one rename
 * away from being wrong. It is retained for the broad `view` / `reversible-edit`
 * body of the catalog, where a misread costs accuracy but not safety; commands
 * in a confirmation-requiring class are expected to declare their class at the
 * definition site instead (see `editorCommandSideEffectRequiresConfirmation`
 * and the catalog pin test). The dangerous-class branches below are kept as a
 * fail-closed backstop: an undeclared command that still looks destructive or
 * external is gated rather than waved through.
 */
function inferredSideEffect(group: string, title: string): EditorCommandSideEffect {
  const normalizedGroup = group.trim().toLowerCase();
  const normalizedTitle = title.trim().toLowerCase();

  // Guides are document state on an undo-tracked revision, so they must not
  // fall through to the View group's camera-only rule below.
  if (/^(new guide|clear guides)/.test(normalizedTitle)) {
    return 'reversible-edit';
  }

  if (normalizedTitle.startsWith('copy') || normalizedTitle.includes('handoff')) {
    return 'external';
  }

  if (/\bclear (?:history|recent)\b/.test(normalizedTitle)) {
    return 'destructive';
  }

  if (/^(view|window|help|tools|tool options)$/.test(normalizedGroup)) {
    return 'view';
  }

  // Written for the View menu's camera verbs. It is deliberately NOT extended
  // to 'show'/'hide'/'fit' in the Layer menu, where those words describe a
  // change to the document rather than to the camera — those commands declare
  // 'reversible-edit' explicitly.
  if (/^(show|hide|fit|actual size|zoom)/.test(normalizedTitle)) {
    return 'view';
  }

  if (normalizedGroup === 'file' || /\b(download|save|export|open|place|paste)\b/.test(normalizedTitle)) {
    return 'external';
  }

  if (/\b(flatten|delete|merge down|rasterize|apply layer mask|crop|cut pixels)\b/.test(normalizedTitle)) {
    return 'destructive';
  }

  if (/\b(status|summary|inspect)\b/.test(normalizedTitle)) {
    return 'read';
  }

  return 'reversible-edit';
}

export function editorCommandAutomationMeta(
  group: string,
  title: string,
  options: { id?: string; requiresInput?: boolean; sideEffect?: EditorCommandSideEffect } = {},
): EditorCommandAutomationMeta {
  const sideEffect = options.sideEffect ?? inferredSideEffect(group, title);

  return {
    id: options.id?.trim() || 'editor.' + slug(group) + '.' + slug(stableCommandTitle(title)),
    requiresConfirmation: editorCommandSideEffectRequiresConfirmation(sideEffect),
    requiresInput: options.requiresInput ?? false,
    sideEffect,
    sideEffectSource: options.sideEffect ? 'declared' : 'inferred',
  };
}

function isSatisfied(source: EditorCommandSource): boolean {
  return !source.enabled && source.alreadySatisfied === true;
}

export async function executePreparedEditorCommand(prepared: PreparedEditorCommandExecution): Promise<ExecutedEditorCommand> {
  if (!prepared.command || !prepared.descriptor) {
    // The prepare ladder already named the reason; carry its first code so the
    // throw is as machine-readable as the record it came from.
    const code = prepared.refusals[0];

    throw code
      ? new EditorCommandRefusalError(code, prepared.errors.join('\n') || 'Editor command cannot run.')
      : new Error(prepared.errors.join('\n') || 'Editor command cannot run.');
  }

  if (isSatisfied(prepared.command)) {
    return { awaited: false, result: undefined };
  }

  // Zero arguments unless the caller completed a declared parameters schema.
  // Every other command is invoked exactly as it always was: `run` is populated
  // from a concrete menu callback, and one that happens to accept a first
  // argument must never start receiving one.
  const pending = prepared.parameters === null ? prepared.command.run() : prepared.command.run(prepared.parameters);
  const awaited = isRecord(pending) && typeof pending.then === 'function';
  const result = await pending;

  const explicitNoOp = isRecord(result) && result.status === 'no-op';
  const unchangedDocument = isRecord(result)
    && result.sideEffect === 'document'
    && typeof result.documentRevisionBefore === 'number'
    && typeof result.documentRevisionAfter === 'number'
    && result.documentRevisionBefore === result.documentRevisionAfter;

  if (explicitNoOp || unchangedDocument) {
    throw new EditorCommandRefusalError(
      explicitNoOp ? runRefusalCode(result) : 'run-empty-result',
      isRecord(result) && typeof result.reason === 'string' && result.reason.trim().length > 0
        ? result.reason
        : prepared.descriptor.title + ' did not change the editor.',
    );
  }

  if (prepared.parameters !== null && (!isRecord(result)
    || result.sideEffect !== 'document'
    || typeof result.documentRevisionBefore !== 'number'
    || typeof result.documentRevisionAfter !== 'number'
    || result.documentRevisionAfter <= result.documentRevisionBefore)) {
    throw new EditorCommandRefusalError('run-result-unverified', prepared.descriptor.title + ' returned no document completion receipt.');
  }

  return { awaited, result };
}

export function editorCommandDescriptor(source: EditorCommandSource): AutomationEditorCommand {
  const automation = source.automation ?? editorCommandAutomationMeta(source.group, source.title, {
    id: 'editor.' + source.id.split(':').map(slug).join('.'),
  });

  const parameters = OWN_PROPERTY.call(EDITOR_COMMAND_PARAMETERS_V1, automation.id)
    ? EDITOR_COMMAND_PARAMETERS_V1[automation.id]
    : undefined;

  return {
    // A reason belongs to a command that cannot run; sources other than the menu bar may still carry a stale one.
    ...(!source.enabled && source.disabledReason ? { disabledReason: source.disabledReason } : {}),
    enabled: source.enabled,
    group: source.group,
    id: automation.id,
    ...(source.keywords ? { keywords: source.keywords } : {}),
    ...(parameters ? { parameters } : {}),
    requiresConfirmation: automation.requiresConfirmation,
    requiresInput: automation.requiresInput,
    ...(source.shortcut ? { shortcut: source.shortcut } : {}),
    sideEffect: automation.sideEffect,
    title: source.title,
  };
}

function matchesQuery(command: AutomationEditorCommand, query: string): boolean {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);

  if (tokens.length === 0) {
    return true;
  }

  const haystack = [command.id, command.title, command.group, command.keywords ?? ''].join(' ').toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

export function listAutomationEditorCommands(
  sources: readonly EditorCommandSource[],
  request: AutomationEditorCommandListRequest = {},
): AutomationEditorCommandCatalog {
  const descriptors = sources.map(editorCommandDescriptor);
  const group = request.group?.trim().toLowerCase() ?? '';
  const query = request.query ?? '';
  const includeDisabled = request.includeDisabled ?? true;
  const limit = Math.max(1, Math.min(500, Math.round(request.limit ?? 60)));
  const filtered = descriptors.filter((command) => (
    (includeDisabled || command.enabled)
    && (group.length === 0 || command.group.toLowerCase() === group)
    && matchesQuery(command, query)
  ));

  return {
    commands: filtered.slice(0, limit),
    groups: Array.from(new Set(descriptors.map((command) => command.group))).sort((a, b) => a.localeCompare(b)),
    returned: Math.min(filtered.length, limit),
    total: filtered.length,
  };
}

export function findAutomationEditorCommand(
  sources: readonly EditorCommandSource[],
  id: string,
): { descriptor: AutomationEditorCommand; source: EditorCommandSource } | null {
  const normalizedId = id.trim();

  for (const source of sources) {
    const descriptor = editorCommandDescriptor(source);

    if (descriptor.id === normalizedId) {
      return { descriptor, source };
    }
  }

  return null;
}

export function prepareEditorCommandExecution(
  sources: readonly EditorCommandSource[],
  request: AutomationEditorCommandRunRequest,
): PreparedEditorCommandExecution {
  const found = findAutomationEditorCommand(sources, request.id);

  if (!found) {
    return {
      command: null,
      descriptor: null,
      errors: ['Editor command "' + request.id + '" was not found. List commands before executing.'],
      parameters: null,
      refusals: ['command-not-found'],
    };
  }

  const errors: string[] = [];
  const refusals: EditorCommandRefusalCodeV1[] = [];

  // A command that takes input cannot be satisfied before that input is known.
  if (!found.descriptor.enabled && (!isSatisfied(found.source) || found.descriptor.requiresInput)) {
    errors.push(found.descriptor.disabledReason ?? (found.descriptor.title + ' is unavailable in the current editor state.'));
    refusals.push('command-disabled');
  }

  // Parameters resolve the *input* gate and nothing else. The ladder order is
  // unchanged: availability, then input, then confirmation.
  let parameters: EditorCommandParameters | null = null;

  if (request.parameters !== undefined) {
    const specs = found.descriptor.parameters;

    if (!specs) {
      errors.push(found.descriptor.title + ' does not accept parameters. Run it with allowUi so a human can complete it.');
      refusals.push('params-not-declared');
    } else {
      const parsed = parseEditorCommandParameters(specs, request.parameters);

      if (parsed.ok) {
        parameters = parsed.value;
      } else {
        errors.push(found.descriptor.title + ' refused the supplied parameters (' + parsed.code + '). Preview the command to read its parameters schema; values are never clamped.');
        refusals.push(parsed.code);
      }
    }
  }

  if (found.descriptor.requiresInput && parameters === null && request.allowUi !== true) {
    errors.push(found.descriptor.title + ' opens a visible dialog. Set allowUi to true only when a human can complete it.');
    refusals.push('input-required');
  }
  // Deliberately independent of `parameters`: knowing *what* to run has never
  // been permission to run it.
  if (found.descriptor.requiresConfirmation && request.confirmed !== true) {
    errors.push(found.descriptor.title + ' has a ' + found.descriptor.sideEffect + ' side effect. Preview it, then set confirmed to true.');
    refusals.push('confirmation-required');
  }

  return {
    command: errors.length === 0 ? found.source : null,
    descriptor: found.descriptor,
    errors,
    parameters: errors.length === 0 ? parameters : null,
    refusals,
  };
}
