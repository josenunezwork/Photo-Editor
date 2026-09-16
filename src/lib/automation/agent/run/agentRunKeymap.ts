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
 * `shouldIgnoreGlobalEditorKeymapEvent` (`src/lib/shell/keymap.ts`) returns the whole
 * event to automation UI for any target inside
 * `[data-automation-workspace-host]`, which the Agent Run `<section>` sets. So a
 * binding here cannot mutate the editor document. It can still *shadow* a
 * shortcut a user expects, so every key below was checked against `SHORTCUTS`
 * and `TOOL_SHORTCUTS` in `src/lib/shell/keymap.ts` and the palette catalog in
 * `src/lib/command/commandPalette.ts`:
 *
 * - `Alt`/`Option` chords are unclaimed everywhere — the global keymap returns
 *   early on `event.altKey`, and no tool or palette entry uses Alt.
 * - `Cmd/Ctrl+Enter` is unclaimed by the editor, the palette, and the browser.
 *   It is claimed **twice** in this table on purpose (IMP35, ux lens #2): the
 *   chord names the current primary pipeline action, so it approves while a
 *   proposal is pending and otherwise prepares the exact preview when that is
 *   the next step. Table order is the precedence; the resolver walks past a
 *   binding whose gate is closed instead of refusing the chord outright.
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
  | 'dismiss'
  /**
   * `.codex/cr4-undo-is-the-consent.md` § 5.3 — hold Backslash to show this
   * Instant window's saved comparison
   * point. It is a HOLD, so it is the only action in this table with a release
   * half (`resolveAgentRunKeyReleaseV1`), and it is the only one that shows
   * pixels rather than naming a handler that changes state.
   */
  | 'compare-run-checkpoint';

/** The release half of a held binding. Restoring is not an action of its own. */
export type AgentRunKeyReleaseActionV1 = 'release-run-checkpoint';

/** The physical keys the table may bind. Closed so labels stay exhaustive. */
export type AgentRunKeyCodeV1 =
  | 'Backslash'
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
  /**
   * Open only while Prepare Exact Preview is the surface's *primary* action —
   * no rendered preview yet, no proposal pending — on top of everything the
   * plain `prepare-preview` gate requires. This is what lets `Cmd/Ctrl+Enter`
   * mean "do the next thing" without ever re-preparing over a live preview,
   * a paused run, or a pending review.
   */
  | 'prepare-primary'
  | 'stop-run'
  | 'dismissable-sheet'
  /**
   * Open only while an exact run checkpoint exists and can still be shown.
   * Outside Agent Run, Backslash keeps its shipped global meaning (hold to
   * peek before effects); the automation boundary already decides which of the
   * two owns the key, and this gate decides whether ours has anything to show.
   */
  | 'run-checkpoint-comparison';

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
  // IMP35 (ux lens #2): the same chord, one pipeline step earlier. Every chat
  // surface trains Cmd/Ctrl+Enter as "do the next thing", and before a preview
  // exists the next thing here is the free, local, consentless Prepare Exact
  // Preview. The approve binding above wins whenever a proposal is pending —
  // table order is the precedence, and the resolver falls through a closed
  // gate rather than refusing the chord.
  Object.freeze({
    action: 'prepare-preview' as const,
    code: 'Enter' as const,
    mod: true,
    alt: false,
    shift: false,
    gate: 'prepare-primary' as const,
    description: 'Prepare the exact preview when that is the next step',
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
    action: 'compare-run-checkpoint' as const,
    code: 'Backslash' as const,
    mod: false,
    alt: false,
    shift: false,
    gate: 'run-checkpoint-comparison' as const,
    description: 'Hold to compare with the saved point before this window',
  }),
  Object.freeze({
    action: 'dismiss' as const,
    code: 'Escape' as const,
    mod: false,
    alt: false,
    shift: false,
    gate: 'dismissable-sheet' as const,
    description: 'Return from the open Compare Options sheet',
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
// The narrow Agent workspace is itself a modal dialog, but it is the keymap's
// owning surface rather than a nested layer. Excluding that explicit shell
// marker lets inline decisions such as Compare Options consume Escape while
// genuine child dialogs and alertdialogs still fail closed.
const MODAL_SELECTOR =
  '[role="dialog"]:not([data-agent-workspace-sheet]), ' +
  '[role="alertdialog"]:not([data-agent-workspace-sheet]), ' +
  '[aria-modal="true"]:not([data-agent-workspace-sheet])';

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
  /**
   * True while Prepare Exact Preview is the current primary action — the
   * surface has no rendered preview, so preparing is the pipeline's next step.
   * Mirrors the Prepare button's `data-agent-run-primary-action` condition.
   */
  readonly preparePrimary: boolean;
  /** True only while an in-flight run can be stopped; never the Clear variant. */
  readonly canStopRun: boolean;
  /** True while a Compare Options sheet is open and dismissable. */
  readonly dismissableSheetOpen: boolean;
  /** True while the reject-with-feedback field is mounted on the review card. */
  readonly feedbackAvailable: boolean;
  readonly proposalPending: boolean;
  /**
   * CR4 — true only while an exact, still-valid run checkpoint can be shown.
   * Optional and defaulted closed, so a caller that has never heard of Instant
   * cannot accidentally open the binding.
   */
  readonly runCheckpointComparisonAvailable?: boolean;
  readonly stage: AgentRunKeyStageV1;
  readonly targetKind: AgentRunKeyTargetKindV1;
}

/**
 * Everything a gate reads, minus the event target. The cheat sheet needs to
 * know whether a binding is live *right now* without inventing a target, so
 * availability is stated over this narrower snapshot and the resolver's own
 * context structurally satisfies it.
 */
export type AgentRunKeyAvailabilityV1 = Omit<AgentRunKeyContextV1, 'targetKind'>;

function gateOpen(gate: AgentRunKeyGateV1, context: AgentRunKeyAvailabilityV1): boolean {
  switch (gate) {
    case 'always':
      return true;
    case 'proposal-pending':
      return context.proposalPending;
    case 'proposal-feedback':
      return context.proposalPending && context.feedbackAvailable;
    case 'prepare-preview':
      return context.canPreparePreview && !PREPARE_BLOCKING_STAGES.has(context.stage);
    case 'prepare-primary':
      // Disjoint from `proposal-pending` by construction, so the two
      // Cmd/Ctrl+Enter bindings can never both be open at once and the cheat
      // sheet never advertises a row the resolver would route elsewhere.
      return (
        !context.proposalPending &&
        context.preparePrimary &&
        context.canPreparePreview &&
        !PREPARE_BLOCKING_STAGES.has(context.stage)
      );
    case 'stop-run':
      return context.canStopRun;
    case 'dismissable-sheet':
      return context.dismissableSheetOpen;
    case 'run-checkpoint-comparison':
      return context.runCheckpointComparisonAvailable === true;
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
 * combination the table does not name, and for a chord whose every matching
 * binding's gate is closed in this context.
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
    // IMP35: a closed gate falls through rather than refusing the chord, so a
    // chord bound more than once (Cmd/Ctrl+Enter) names the first binding in
    // table order whose gate is open — the current primary action. A chord
    // whose every gate is closed still resolves to null, never to a guess.
    if (!gateOpen(binding.gate, context)) continue;
    return binding.action;
  }
  return null;
}

const KEY_LABELS: Readonly<Record<AgentRunKeyCodeV1, Readonly<Record<AgentRunKeyPlatformV1, string>>>> =
  Object.freeze({
    Backslash: Object.freeze({ mac: '\\', other: '\\' }),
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

const SPOKEN_KEY_NAMES: Readonly<Record<AgentRunKeyCodeV1, string>> = Object.freeze({
  Backslash: 'Backslash',
  Enter: 'Return',
  Escape: 'Escape',
  KeyF: 'F',
  KeyK: 'K',
  KeyP: 'P',
  KeyR: 'R',
  KeyS: 'S',
});

/**
 * The chord as a screen reader should say it.
 *
 * `agentRunKeyLabel` is glyph-first (`⌘↩`, `⌥R`) because that is what is
 * printed on the operator's keyboard, but glyphs are announced inconsistently
 * — a lone `⌥` is silence in some screen readers and "option sign" in others,
 * and `↩` is routinely read as "leftwards arrow with hook". The cheat sheet
 * therefore renders the glyph visually and this string to assistive tech, so
 * both audiences get the same instruction.
 */
export function agentRunKeySpokenLabel(
  binding: AgentRunKeyBindingV1,
  platform: AgentRunKeyPlatformV1,
): string {
  const parts: string[] = [];
  if (binding.mod) parts.push(platform === 'mac' ? 'Command' : 'Control');
  if (binding.alt) parts.push(platform === 'mac' ? 'Option' : 'Alt');
  if (binding.shift) parts.push('Shift');
  parts.push(SPOKEN_KEY_NAMES[binding.code]);
  return parts.join(' ');
}

/**
 * Where in a run a binding is usable. Derived from the gate rather than stored
 * on the binding, so a new action cannot ship without landing in a phase: the
 * switch is exhaustive over the gate union.
 *
 * The order below is the order of a run — prepare a preview, watch it work,
 * decide about what it produced — which is the order the cheat sheet lists,
 * so reading the sheet top to bottom describes the keyboard path through a run.
 */
export type AgentRunKeyPhaseV1 = 'prepare' | 'in-flight' | 'decision' | 'sheet' | 'anywhere';

export const AGENT_RUN_KEY_PHASE_ORDER_V1: readonly AgentRunKeyPhaseV1[] = Object.freeze([
  'prepare',
  'in-flight',
  'decision',
  'sheet',
  'anywhere',
]);

export function agentRunKeyPhaseV1(gate: AgentRunKeyGateV1): AgentRunKeyPhaseV1 {
  switch (gate) {
    case 'prepare-preview':
    case 'prepare-primary':
      return 'prepare';
    case 'stop-run':
      return 'in-flight';
    case 'proposal-pending':
    case 'proposal-feedback':
    case 'run-checkpoint-comparison':
      // Comparing an applied edit with the point before it IS the decision
      // phase: it is how a person answers "was that better".
      return 'decision';
    case 'dismissable-sheet':
      return 'sheet';
    case 'always':
      return 'anywhere';
  }
}

/**
 * Whether one binding's gate is open in this snapshot. Exported so the cheat
 * sheet can say which shortcuts are live right now from the same predicate the
 * resolver uses — a second availability table would be a lie waiting to happen.
 */
export function agentRunKeyAvailableV1(
  binding: AgentRunKeyBindingV1,
  availability: AgentRunKeyAvailabilityV1,
): boolean {
  if (!AGENT_RUN_KEY_STAGES.has(availability.stage)) return false;
  return gateOpen(binding.gate, availability);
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

/** One cheat-sheet row, told in full: chord, how to say it, and whether it is live. */
export interface AgentRunShortcutDetailRowV1 extends AgentRunShortcutRowV1 {
  /**
   * `null` when the caller supplied no run snapshot — the sheet then documents
   * the binding without claiming anything about right now. It never guesses.
   */
  readonly available: boolean | null;
  readonly phase: AgentRunKeyPhaseV1;
  readonly spokenKeyLabel: string;
}

/** One phase's rows, in table order. */
export interface AgentRunShortcutGroupV1 {
  readonly phase: AgentRunKeyPhaseV1;
  readonly rows: readonly AgentRunShortcutDetailRowV1[];
}

/**
 * The cheat sheet's grouped view-model: every binding, bucketed by the phase of
 * a run it belongs to, in run order, with each row's live availability when the
 * caller knows it.
 *
 * Derived wholly from the binding table and the same gate predicate the
 * resolver uses, so the sheet cannot document a shortcut that does not exist,
 * omit one that does, or disagree with the resolver about whether it will fire.
 * Deterministic: identical arguments in, identical groups out.
 */
export function agentRunShortcutGroupsV1(
  platform: AgentRunKeyPlatformV1,
  availability?: AgentRunKeyAvailabilityV1 | null,
): readonly AgentRunShortcutGroupV1[] {
  const groups: AgentRunShortcutGroupV1[] = [];
  for (const phase of AGENT_RUN_KEY_PHASE_ORDER_V1) {
    const rows = AGENT_RUN_KEY_BINDINGS_V1.filter(
      (binding) => agentRunKeyPhaseV1(binding.gate) === phase,
    ).map((binding) =>
      Object.freeze({
        action: binding.action,
        available: availability ? agentRunKeyAvailableV1(binding, availability) : null,
        description: binding.description,
        keyLabel: agentRunKeyLabel(binding, platform),
        phase,
        spokenKeyLabel: agentRunKeySpokenLabel(binding, platform),
      }),
    );
    if (rows.length > 0) groups.push(Object.freeze({ phase, rows: Object.freeze(rows) }));
  }
  return Object.freeze(groups);
}

/**
 * The release half of the one held binding.
 *
 * A hold has two halves and they are not symmetric: the press must be gated,
 * because showing different pixels is a state change, while the release must
 * be almost UNGATED, because failing to restore leaves the operator looking at
 * a stale image and believing it is current. So this refuses only on the two
 * grounds that mean "this keystroke was never ours" — a text-entry or
 * modal-owned target, and an IME composition — and deliberately ignores the
 * gate, the stage, and auto-repeat.
 *
 * The caller must ALSO restore on blur, visibility loss, and unmount; a keyup
 * that never arrives is the normal case when focus leaves mid-hold.
 */
export function resolveAgentRunKeyReleaseV1(
  event: AgentRunKeyEventV1,
  context: Pick<AgentRunKeyContextV1, 'targetKind'>,
  platform: AgentRunKeyPlatformV1,
): AgentRunKeyReleaseActionV1 | null {
  if (context.targetKind !== 'surface') return null;
  if (event.isComposing === true) return null;
  if (event.code !== 'Backslash') return null;
  // Modifiers are checked against the binding so a chord that never showed
  // anything cannot claim to be restoring it.
  const binding = AGENT_RUN_KEY_BINDINGS_V1.find(
    (candidate) => candidate.action === 'compare-run-checkpoint',
  );
  if (!binding || !modifiersMatch(binding, event, platform)) return null;
  return 'release-run-checkpoint';
}
