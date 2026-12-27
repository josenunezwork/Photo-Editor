import { ADJUSTMENT_COMMAND_VALUES } from '@/lib/automation/recipe/commandValues/adjustments';
import { LOOK_COMMAND_VALUES } from '@/lib/automation/recipe/commandValues/look';
import { SELECTION_COMMAND_VALUES } from '@/lib/automation/recipe/commandValues/sel';
import {
  type AutomationEditorCommand,
  type AutomationEditorCommandCatalog,
  type AutomationEditorCommandListRequest,
  type AutomationEditorCommandRunRequest,
  EDITOR_COMMAND_REFUSAL_CODES_V1,
  editorCommandAutomationMeta,
  type EditorCommandParameters,
  type EditorCommandParamSpec,
  type EditorCommandRefusalCodeV1,
  type EditorCommandSource,
  type ExecutedEditorCommand,
  type PreparedEditorCommandExecution,
  slug,
} from '@/lib/automation/recipe/editorCommands';
import { OWN_PROPERTY, parseEditorCommandParameters } from '@/lib/automation/recipe/editorCommandParameters';
import { LAYER_COMMAND_VALUES } from '@/lib/automation/recipe/commandValues/layer';
import { CANVAS_COMMAND_VALUES } from '@/lib/automation/recipe/commandValues/canvas';
import { isViewParameterReceipt, keywordPhraseBonus, withChooseLayerHint } from '@/lib/automation/recipe/chooseLayerHint';
import { REPAIR_COMMAND_VALUES } from '@/lib/automation/recipe/commandValues/repair';
import { COLOR_RANGE_CRITERION_OPTIONS, COLOR_RANGE_MODE_OPTIONS } from '@/lib/color/colorRange';
import { isRecord } from '@/lib/guards';
import { photoActionCommandParameters } from '@/lib/wholeLayerFilterParams';

function isSatisfied(source: EditorCommandSource): boolean {
  return !source.enabled && source.alreadySatisfied === true;
}

/** A command with values looked, and there was nothing to do: no failure, and nothing changed. Its `reason` says why. */
export const isNothingDone = (result: unknown): boolean => isRecord(result) && result.status === 'nothing-done';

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

  if (isNothingDone(result)) return { awaited, result };

  const explicitNoOp = isRecord(result) && result.status === 'no-op';
  const unchangedDocument = isRecord(result)
    && result.sideEffect === 'document'
    && typeof result.documentRevisionBefore === 'number'
    && typeof result.documentRevisionAfter === 'number'
    && result.documentRevisionBefore === result.documentRevisionAfter;

  if (explicitNoOp || unchangedDocument) {
    throw new EditorCommandRefusalError(
      explicitNoOp ? runRefusalCode(result) : 'run-empty-result',
      withChooseLayerHint(
        isRecord(result) && typeof result.reason === 'string' && result.reason.trim().length > 0
          ? result.reason
          : prepared.descriptor.title + ' did not change the editor.'
      )
    );
  }

  if (prepared.parameters !== null && !isViewParameterReceipt(prepared.descriptor.sideEffect, result) && (!isRecord(result)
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

/** How well a command answers the words: its name before its menu and its keywords. 0 when it has none of them. */
function queryFit(command: AutomationEditorCommand, tokens: readonly string[]): { readonly found: number; readonly fit: number } {
  const title = command.title.toLowerCase(), names = title.split(/[^a-z0-9]+/);
  const rest = [command.id, command.group, command.keywords ?? ''].join(' ').toLowerCase();
  let found = 0, fit = keywordPhraseBonus(command, tokens);
  for (const token of tokens) {
    const worth = names.includes(token) ? 3 : title.includes(token) ? 2 : rest.includes(token) ? 1 : 0;
    found += worth > 0 ? 1 : 0;
    fit += worth;
  }
  return { found, fit };
}

/** The commands that have every word, best named first; when none has, those that have most of them. */
function answerQuery(commands: readonly AutomationEditorCommand[], query: string): readonly AutomationEditorCommand[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return commands;
  const rated = commands.map((command) => ({ command, ...queryFit(command, tokens) }));
  const most = rated.reduce((best, { found }) => Math.max(best, found), 0);
  return most === 0 ? [] : rated.filter(({ found }) => found === most).sort((a, b) => b.fit - a.fit).map(({ command }) => command);
}

/** The values a command takes, as a program must give them. */
function describeParameters(specs: readonly EditorCommandParamSpec[]): string {
  return specs.map((spec) => {
    const shape = spec.kind === 'number'
      ? (spec.integer ? 'whole number ' : 'number ') + spec.min + ' to ' + spec.max + (spec.unit ? ' ' + spec.unit : '')
      : spec.kind === 'enum' ? 'one of ' + spec.options.join(', ')
        : spec.kind === 'color' ? 'color such as #1f3a5f, in small letters'
          : spec.kind === 'text' ? 'text of ' + spec.minLength + ' to ' + spec.maxLength + ' characters'
            : 'true or false';
    const notes = [shape, ...(spec.about ? [spec.about] : []), ...(spec.default !== undefined ? ['default ' + String(spec.default)] : spec.optional ? ['may be left out'] : [])];
    return spec.name + ' (' + notes.join('; ') + ')';
  }).join(', ');
}

function parameterRequirementLead(title: string, specs: readonly EditorCommandParamSpec[], opensWindow: boolean): string {
  const hasDefaults = specs.some((spec) => spec.default !== undefined);
  const allHaveDefaults = hasDefaults && specs.every((spec) => spec.default !== undefined);
  if (!hasDefaults) {
    return opensWindow
      ? title + ' runs without a window when you give all of these values: ' + describeParameters(specs) + '.'
      : title + ' needs all of these values: ' + describeParameters(specs) + '.';
  }
  if (allHaveDefaults) {
    return opensWindow
      ? title + ' runs without a window with these values (each has a default and may be left out): ' + describeParameters(specs) + '.'
      : title + ' takes these values (each has a default and may be left out): ' + describeParameters(specs) + '.';
  }
  return opensWindow
    ? title + ' runs without a window when you give every value without a default (any with a default may be left out): ' + describeParameters(specs) + '.'
    : title + ' needs every value without a default (any with a default may be left out): ' + describeParameters(specs) + '.';
}

export function listAutomationEditorCommands(
  sources: readonly EditorCommandSource[],
  request: AutomationEditorCommandListRequest = {}
): AutomationEditorCommandCatalog {
  const descriptors = sources.map(editorCommandDescriptor);
  const group = request.group?.trim().toLowerCase() ?? '';
  const query = request.query ?? '';
  const includeDisabled = request.includeDisabled ?? true;
  const limit = Math.max(1, Math.min(500, Math.round(request.limit ?? 60)));
  const filtered = answerQuery(descriptors.filter((command) => (
    (includeDisabled || command.enabled)
    && (group.length === 0 || command.group.toLowerCase() === group)
  )), query);

  return {
    commands: filtered.slice(0, limit),
    groups: Array.from(new Set(descriptors.map((command) => command.group))).sort((a, b) => a.localeCompare(b)),
    returned: Math.min(filtered.length, limit),
    total: filtered.length,
  };
}

export function findAutomationEditorCommand(
  sources: readonly EditorCommandSource[],
  id: string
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

/** The ids of the commands a reason names by their menu ("for example with Select ▸ Subject"): a program has no menu to open. */
function idsOfNamedCommands(reason: string, sources: readonly EditorCommandSource[]): string {
  const ids = [...reason.matchAll(/(\p{L}+) ▸ (?:[^▸.,;]+ ▸ )*([^▸.,;]+)/gu)].flatMap(([path, group, rest]) => {
    const said = rest!.toLowerCase();
    const named = sources.filter((source) => source.group === group && (said + ' ').startsWith(source.title.toLowerCase().replace(/…$/, '') + ' '))
      .sort((a, b) => b.title.length - a.title.length)[0];
    return named ? [' ' + path.slice(0, path.length - rest!.length) + named.title + ' is ' + editorCommandDescriptor(named).id + '.'] : [];
  });
  return [...new Set(ids)].join('');
}

export function prepareEditorCommandExecution(
  sources: readonly EditorCommandSource[],
  request: AutomationEditorCommandRunRequest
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
    const reason = found.descriptor.disabledReason;
    const ids = reason ? idsOfNamedCommands(reason, sources) : '';
    errors.push(withChooseLayerHint(reason ? (ids && !reason.endsWith('.') ? reason + '.' : reason) + ids : found.descriptor.title + ' is unavailable in the current editor state.'));
    refusals.push('command-disabled');
  }

  // Parameters resolve the *input* gate and nothing else. The ladder order is
  // unchanged: availability, then input, then confirmation.
  let parameters: EditorCommandParameters | null = null;

  if (request.parameters !== undefined) {
    const specs = found.descriptor.parameters;

    if (!specs) {
      // A command with a window says so below, whether or not values came with it.
      if (!found.descriptor.requiresInput) errors.push(found.descriptor.title + ' takes no values, and nothing was changed. Without parameters it runs with its starting settings; some adjustments start at 0 and change nothing until a person moves a slider, so look at the photo afterwards.');
      refusals.push('params-not-declared');
    } else {
      const parsed = parseEditorCommandParameters(specs, request.parameters);

      if (parsed.ok) {
        parameters = parsed.value;
      } else {
        errors.push('Nothing was changed: a value is missing, unknown or outside its limits; none is corrected.'
          // A command with a window lists its values in the sentence below.
          + (found.descriptor.requiresInput ? '' : ' ' + parameterRequirementLead(found.descriptor.title, specs, false)));
        refusals.push(parsed.code);
      }
    }
  }

  if (found.descriptor.requiresInput && parameters === null && request.allowUi !== true) {
    errors.push(found.descriptor.parameters
      ? parameterRequirementLead(found.descriptor.title, found.descriptor.parameters, true)
      : found.descriptor.title + ' takes no values: it opens a window that only a person can fill in. Nothing was changed. Look for another command that does the same, or leave this step to the person (allowUi: true only when one sits there).');
    refusals.push('input-required');
  }
  // Deliberately independent of `parameters`: knowing *what* to run has never
  // been permission to run it.
  if (found.descriptor.requiresConfirmation && request.confirmed !== true) {
    errors.push(found.descriptor.title + (found.descriptor.sideEffect === 'destructive' ? ' deletes, cuts or flattens something' : ' reaches outside the editor') + ', so the person must say yes first. Nothing was changed. Ask them, then run it with confirmed: true.');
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
    allowUi: { type: 'boolean', default: false, description: 'Allow a command that opens a visible dialog for human completion. Not needed when the command declares parameters and every one without a default is supplied.' },
    confirmed: { type: 'boolean', default: false, description: 'Required for destructive or external side effects. Parameters never substitute for it.' },
    parameters: { type: 'object', description: 'Scalar values for a command whose preview reports a parameters schema. Every declared parameter without a default is required (any that is optional or has a default may be left out), and an out-of-range value is refused rather than clamped.' },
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
  COLOR_RANGE_CRITERION_OPTIONS.map((option) => option.value)
);
const COLOR_RANGE_MODE_VALUES: readonly string[] = Object.freeze(
  COLOR_RANGE_MODE_OPTIONS.map((option) => option.value)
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
  ...ADJUSTMENT_COMMAND_VALUES,
  ...LOOK_COMMAND_VALUES,
  ...LAYER_COMMAND_VALUES,
  ...SELECTION_COMMAND_VALUES,
  ...CANVAS_COMMAND_VALUES,
  ...REPAIR_COMMAND_VALUES,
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
export function runRefusalCode(result: unknown): EditorCommandRefusalCodeV1 {
  if (!isRecord(result)) {
    return 'run-no-op';
  }

  const descriptor = Object.getOwnPropertyDescriptor(result, 'code');
  const code = descriptor && OWN_PROPERTY.call(descriptor, 'value') ? descriptor.value : undefined;

  return typeof code === 'string' && REFUSAL_CODES.has(code)
    ? code as EditorCommandRefusalCodeV1
    : 'run-no-op';
}
