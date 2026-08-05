/**
 * The single source of truth for the Agent Run surface's keyboard shortcuts.
 *
 * Pure and DOM-free: the resolver consumes a minimal structural event shape and
 * a closed context snapshot, so every binding, boundary, and refusal is unit
 * testable in the Node vitest environment. The workspace owns the listener and
 * the handlers; this module owns *whether* a keystroke is an Agent Run action.
 *
 * Zero authority. Resolving an action never approves, consents, mints budget,
 * or bypasses a checkpoint — it only names which of the surface's existing
 * human-gesture handlers this keystroke stands for. Every binding is a no-op in
 * a context where its action is unavailable: the resolver returns `null` rather
 * than an action the surface would then reject.
 *
 * ## Editor-keymap collision check (2026-08-05)
 *
 * The dock is already fenced off from the global editor keymap:
 * `shouldIgnoreGlobalEditorKeymapEvent` (`src/lib/keymap.ts`) returns the whole
 * event to automation UI for any target inside
 * `[data-automation-workspace-host]`, which the Agent Run `<section>` sets. So a
 * binding here cannot mutate the editor document. It can still *shadow* a
 * shortcut a user expects, so every key below was checked against `SHORTCUTS`
 * and `TOOL_SHORTCUTS` in `src/lib/keymap.ts` and the palette catalog in
 * `src/lib/commandPalette.ts`:
 *
 * - `Alt`/`Option` chords are unclaimed everywhere — the global keymap returns
 *   early on `event.altKey`, and no tool or palette entry uses Alt.
 * - `Cmd/Ctrl+Enter` is unclaimed by the editor, the palette, and the browser.
 * - `?` (`SHORTCUTS.keyboardShortcuts`) is deliberately **not** rebound here:
 *   the cheat sheet uses `Alt+K` so that `?` keeps its one global meaning.
 * - `Escape` is claimed globally only for zen/compare/solo, all of which the
 *   automation fence already excludes; here it dismisses the local sheet.
 *
 * Matching is keyed on `KeyboardEvent.code`, not `key`. On macOS an Option
 * chord rewrites `key` to the composed character (`Option+R` → `®`), so a
 * `key`-based table silently stops matching on the platform whose modifier we
 * use. `code` is layout- and modifier-independent, matching how the global
 * keymap already handles `Backslash` and `Quote`.
 */

export const AGENT_RUN_KEYMAP_VERSION = 'agent-run-keymap-v1' as const;

/** Every action the Agent Run surface exposes to the keyboard. */
export type AgentRunKeyActionV1 =
  | 'approve-proposal'
  | 'request-revision'
  | 'stop-run'
  | 'prepare-preview'
  | 'open-feedback'
  | 'open-shortcuts'
  | 'dismiss';

/** The physical keys the table may bind. Closed so labels stay exhaustive. */
export type AgentRunKeyCodeV1 =
  | 'Enter'
  | 'Escape'
  | 'KeyF'
  | 'KeyK'
  | 'KeyP'
  | 'KeyR'
  | 'KeyS';

/**
 * The closed gate each binding is live behind. One case per gate keeps the
 * availability switch exhaustive, so a new action cannot ship without stating
 * when it is dead.
 */
export type AgentRunKeyGateV1 =
  | 'always'
  | 'proposal-pending'
  | 'proposal-feedback'
  | 'prepare-preview'
  | 'stop-run'
  | 'dismissable-sheet';

export type AgentRunKeyPlatformV1 = 'mac' | 'other';

/** Mirrors `AgentRunStage` structurally; declared here to avoid a lib → ui import. */
export type AgentRunKeyStageV1 =
  | 'idle'
  | 'preparing-preview'
  | 'awaiting-consent'
  | 'requesting'
  | 'executing'
  | 'paused'
  | 'finished'
  | 'stopped';

const AGENT_RUN_KEY_STAGES: ReadonlySet<string> = new Set<AgentRunKeyStageV1>([
  'idle',
  'preparing-preview',
  'awaiting-consent',
  'requesting',
  'executing',
  'paused',
  'finished',
  'stopped',
]);

/**
 * The stages during which no new local preview may be prepared. The surface's
 * own `canPreparePreview` already excludes them; the resolver re-states the
 * rule so a caller that mis-computes that flag still fails closed.
 */
const PREPARE_BLOCKING_STAGES: ReadonlySet<AgentRunKeyStageV1> = new Set<AgentRunKeyStageV1>([
  'preparing-preview',
  'requesting',
  'executing',
]);

export interface AgentRunKeyBindingV1 {
  readonly action: AgentRunKeyActionV1;
  readonly code: AgentRunKeyCodeV1;
  /** True when the binding requires Meta on mac and Control elsewhere. */
  readonly mod: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  readonly gate: AgentRunKeyGateV1;
  /** Short local description; the cheat sheet renders exactly this. */
  readonly description: string;
}

/**
 * The complete binding table. The cheat sheet renders from this array, so an
 * undocumented shortcut is impossible by construction.
 */
export const AGENT_RUN_KEY_BINDINGS_V1: readonly AgentRunKeyBindingV1[] = Object.freeze([
  Object.freeze({
    action: 'approve-proposal' as const,
    code: 'Enter' as const,
    mod: true,
    alt: false,
    shift: false,
    gate: 'proposal-pending' as const,
    description: 'Approve the proposal under review',
  }),
  Object.freeze({
    action: 'request-revision' as const,
    code: 'KeyR' as const,
    mod: false,
    alt: true,
    shift: false,
    gate: 'proposal-pending' as const,
    description: 'Start over instead of approving',
  }),
  Object.freeze({
    action: 'open-feedback' as const,
    code: 'KeyF' as const,
    mod: false,
    alt: true,
    shift: false,
    gate: 'proposal-feedback' as const,
    description: 'Move focus to the reject-with-feedback field',
  }),
  Object.freeze({
    action: 'prepare-preview' as const,
    code: 'KeyP' as const,
    mod: false,
    alt: true,
    shift: false,
    gate: 'prepare-preview' as const,
    description: 'Prepare or refresh the exact local preview',
  }),
  Object.freeze({
    action: 'stop-run' as const,
    code: 'KeyS' as const,
    mod: false,
    alt: true,
    shift: false,
    gate: 'stop-run' as const,
    description: 'Stop the active run',
  }),
  Object.freeze({
    action: 'open-shortcuts' as const,
    code: 'KeyK' as const,
    mod: false,
    alt: true,
    shift: false,
    gate: 'always' as const,
    description: 'Open this shortcut list',
  }),
  Object.freeze({
    action: 'dismiss' as const,
    code: 'Escape' as const,
    mod: false,
    alt: false,
    shift: false,
    gate: 'dismissable-sheet' as const,
    description: 'Discard the open strength-variant sheet',
  }),
]);

/** How the event target relates to the surface's shortcut boundary. */
export type AgentRunKeyTargetKindV1 = 'text-entry' | 'modal' | 'surface';

/**
 * The minimal structural view of an event target this module needs. Real
 * `Element`s satisfy it; tests pass plain objects for each target kind.
 */
export interface AgentRunKeyTargetV1 {
  readonly isContentEditable?: boolean;
  readonly closest?: (selectors: string) => unknown;
}

const TEXT_ENTRY_SELECTOR = 'input, textarea, select, [contenteditable]';
const MODAL_SELECTOR = '[role="dialog"], [role="alertdialog"], [aria-modal="true"]';

/**
 * Classifies one event target. Text entry wins over modal: a field inside a
 * dialog is still typing, and both outcomes refuse anyway.
 *
 * A target that cannot be classified (no `closest`, e.g. `document` or a
 * detached node) is treated as `'modal'` — the refusing kind — so an
 * unrecognized target can never widen the keymap.
 */
export function agentRunKeyTargetKind(
  target: AgentRunKeyTargetV1 | null | undefined,
): AgentRunKeyTargetKindV1 {
  if (!target) return 'modal';
  if (target.isContentEditable === true) return 'text-entry';
  if (typeof target.closest !== 'function') return 'modal';
  if (target.closest(TEXT_ENTRY_SELECTOR)) return 'text-entry';
  if (target.closest(MODAL_SELECTOR)) return 'modal';
  return 'surface';
}

/** The minimal structural keyboard event the resolver reads. */
export interface AgentRunKeyEventV1 {
  readonly altKey: boolean;
  readonly code: string;
  readonly ctrlKey: boolean;
  readonly isComposing?: boolean;
  readonly metaKey: boolean;
  readonly repeat?: boolean;
  readonly shiftKey: boolean;
}

/** The closed snapshot of what the surface can currently do. */
export interface AgentRunKeyContextV1 {
  /** Mirrors the Prepare button's own enabled condition. */
  readonly canPreparePreview: boolean;
  /** True only while an in-flight run can be stopped; never the Clear variant. */
  readonly canStopRun: boolean;
  /** True while a strength-variant sheet is open and dismissable. */
  readonly dismissableSheetOpen: boolean;
  /** True while the reject-with-feedback field is mounted on the review card. */
  readonly feedbackAvailable: boolean;
  readonly proposalPending: boolean;
  readonly stage: AgentRunKeyStageV1;
  readonly targetKind: AgentRunKeyTargetKindV1;
}

function gateOpen(gate: AgentRunKeyGateV1, context: AgentRunKeyContextV1): boolean {
  switch (gate) {
    case 'always':
      return true;
    case 'proposal-pending':
      return context.proposalPending;
    case 'proposal-feedback':
      return context.proposalPending && context.feedbackAvailable;
    case 'prepare-preview':
      return context.canPreparePreview && !PREPARE_BLOCKING_STAGES.has(context.stage);
    case 'stop-run':
      return context.canStopRun;
    case 'dismissable-sheet':
      return context.dismissableSheetOpen;
  }
}

/**
 * Whether one binding's modifier set matches this event exactly. The
 * non-primary command modifier (Control on mac, Meta elsewhere) is never part
 * of a binding, so its presence always refuses.
 */
function modifiersMatch(
  binding: AgentRunKeyBindingV1,
  event: AgentRunKeyEventV1,
  platform: AgentRunKeyPlatformV1,
): boolean {
  const primary = platform === 'mac' ? event.metaKey : event.ctrlKey;
  const secondary = platform === 'mac' ? event.ctrlKey : event.metaKey;
  return (
    binding.mod === primary &&
    !secondary &&
    binding.alt === event.altKey &&
    binding.shift === event.shiftKey
  );
}

/**
 * The Agent Run action this keystroke stands for, or `null`.
 *
 * Refuses — always to `null`, never to a guess — when the target is a
 * text-entry surface or is owned by a modal, while an IME composition is in
 * progress, on an auto-repeat, for an unknown run stage, for any modifier
 * combination the table does not name, and for any binding whose gate is
 * closed in this context.
 */
export function resolveAgentRunKeyAction(
  event: AgentRunKeyEventV1,
  context: AgentRunKeyContextV1,
  platform: AgentRunKeyPlatformV1,
): AgentRunKeyActionV1 | null {
  if (context.targetKind !== 'surface') return null;
  if (event.isComposing === true) return null;
  // A held key must not re-approve, re-stop, or re-prepare.
  if (event.repeat === true) return null;
  if (!AGENT_RUN_KEY_STAGES.has(context.stage)) return null;
  for (const binding of AGENT_RUN_KEY_BINDINGS_V1) {
    if (binding.code !== event.code) continue;
    if (!modifiersMatch(binding, event, platform)) continue;
    return gateOpen(binding.gate, context) ? binding.action : null;
  }
  return null;
}

const KEY_LABELS: Readonly<Record<AgentRunKeyCodeV1, Readonly<Record<AgentRunKeyPlatformV1, string>>>> =
  Object.freeze({
    Enter: Object.freeze({ mac: '↩', other: 'Enter' }),
    Escape: Object.freeze({ mac: 'Esc', other: 'Esc' }),
    KeyF: Object.freeze({ mac: 'F', other: 'F' }),
    KeyK: Object.freeze({ mac: 'K', other: 'K' }),
    KeyP: Object.freeze({ mac: 'P', other: 'P' }),
    KeyR: Object.freeze({ mac: 'R', other: 'R' }),
    KeyS: Object.freeze({ mac: 'S', other: 'S' }),
  });

/**
 * The human-readable chord for one binding. Platform is an argument: this
 * module never reads `navigator`.
 */
export function agentRunKeyLabel(
  binding: AgentRunKeyBindingV1,
  platform: AgentRunKeyPlatformV1,
): string {
  const parts: string[] = [];
  if (binding.mod) parts.push(platform === 'mac' ? '⌘' : 'Ctrl');
  if (binding.alt) parts.push(platform === 'mac' ? '⌥' : 'Alt');
  if (binding.shift) parts.push(platform === 'mac' ? '⇧' : 'Shift');
  parts.push(KEY_LABELS[binding.code][platform]);
  return platform === 'mac' ? parts.join('') : parts.join('+');
}

/** One rendered cheat-sheet row. */
export interface AgentRunShortcutRowV1 {
  readonly action: AgentRunKeyActionV1;
  readonly description: string;
  readonly keyLabel: string;
}

/**
 * The cheat sheet's complete, frozen view-model, derived from the binding table
 * alone. Deterministic: identical platform in, identical rows out, in table
 * order.
 */
export function agentRunShortcutRowsV1(
  platform: AgentRunKeyPlatformV1,
): readonly AgentRunShortcutRowV1[] {
  return Object.freeze(
    AGENT_RUN_KEY_BINDINGS_V1.map((binding) =>
      Object.freeze({
        action: binding.action,
        description: binding.description,
        keyLabel: agentRunKeyLabel(binding, platform),
      }),
    ),
  );
}
