// Derived, not hand-copied: see the comment on `photoActionCommandParameters`. The module it comes
// from holds descriptors only — no filter algorithms — so this does not pull the pixel-op graph in.
//
// IMP58 removed an `eslint-disable-next-line no-restricted-imports` that used to sit here. It was a
// real, argued exception while the descriptor table lived at `@/ui/canvas/pixelOps/`: this file is
// the one place in `src/lib` that reached up into the UI, against AGENTS.md's UI-neutrality rule.
// The table moved down to `src/lib/`, so the edge is gone and the suppression with it. That matters
// beyond tidiness — with no disable left anywhere, `no-restricted-imports` now fails closed across
// `lib`/`engine`/`model`/`tools`, so the inversion cannot quietly come back the way it arrived.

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
 * Deliberately narrow: bounded numbers, closed enums, booleans, canonical
 * `#rrggbb`, and words that are shown as words. No arrays, no seeds, no paths,
 * and no identifiers — a parameter answers *what*, never *may I*, and never *where*.
 */
export type EditorCommandParamSpec =
  | { readonly about?: string; readonly default?: boolean; readonly kind: 'boolean'; readonly name: string }
  /** Canonical lowercase `#rrggbb`. Shorthand and uppercase are refused, not repaired. */
  | { readonly about?: string; readonly default?: string; readonly kind: 'color'; readonly name: string }
  | { readonly about?: string; readonly default?: string; readonly kind: 'enum'; readonly name: string; readonly options: readonly string[] }
  | { readonly about?: string; readonly default?: number; readonly integer: boolean; readonly kind: 'number'; readonly max: number; readonly min: number; readonly name: string; readonly unit?: string }
  /**
   * What a layer says, is called, or holds as a code (docs/adr/draft-vallayer.md). It is never read as a path, a command
   * or an address to open. `minLength` counts without the blanks around it.
   */
  | { readonly about?: string; readonly default?: string; readonly kind: 'text'; readonly maxLength: number; readonly minLength: number; readonly multiline: boolean; readonly name: string };

export type EditorCommandParamValue = boolean | number | string;
export type EditorCommandParameters = Readonly<Record<string, EditorCommandParamValue>>;

export type EditorCommandOutcomeV1 = typeof EDITOR_COMMAND_OUTCOMES_V1[number];

export type EditorCommandRefusalCodeV1 = typeof EDITOR_COMMAND_REFUSAL_CODES_V1[number];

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

/**
 * Validate a caller-supplied record against a command's declared specs.
 *
 * Every declared parameter without a `default` is required; an omitted parameter
 * that declares a `default` receives that default. Every supplied value is
 * checked exactly: an out-of-range number is `params-out-of-bounds`, never a
 * clamp. Clamping is the dialog's job — at an automation boundary it is a silent
 * lie about what ran.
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
      if (spec.default !== undefined) {
        parsed[spec.name] = spec.default;
        continue;
      }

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

    if (spec.kind === 'text') {
      if (typeof raw !== 'string' || HIDDEN_CHARACTERS.test(spec.multiline ? raw.replaceAll('\n', '') : raw)) {
        return { code: 'params-invalid', ok: false };
      }
      if (raw.length > spec.maxLength || raw.trim().length < spec.minLength) {
        return { code: 'params-out-of-bounds', ok: false };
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

export function slug(value: string): string {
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
/** Invocation alone proves no result; only witnessed work receives a success outcome. */
export const EDITOR_COMMAND_OUTCOMES_V1 = ['completed', 'invoked', 'opened-ui', 'unverified'] as const;
export const OWN_PROPERTY = Object.prototype.hasOwnProperty;
export const CANONICAL_HEX_COLOR = /^#[0-9a-f]{6}$/;
/** Control characters, broken halves of letters, and the marks that turn the reading direction: with those a name can show another address than it holds. */
const HIDDEN_CHARACTERS = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u;
export function ownDataValue(source: Record<string, unknown>, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(source, key);
  return descriptor && OWN_PROPERTY.call(descriptor, 'value') ? descriptor.value : undefined;
}

