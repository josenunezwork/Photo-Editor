import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import {
  AGENT_SAVED_SELECTION_MAX_SLOT_V1,
  AGENT_SAVED_SELECTION_MIN_SLOT_V1,
} from './agentSelection';
import { classifyAgentExecutionCall } from '@/lib/automation/agent/agentExecutionPolicy';

/**
 * AX14 — region briefs on ordinal slots: the composer-side helpers that let a
 * person *write* a saved-selection ordinal the run policy already accepts, and
 * see what that ordinal is currently bound to.
 *
 * Everything here is compose-time and local. The wire is byte-identical (the
 * only provider-bound artifact this module influences is the goal string the
 * person reviews in the composer), and the policy is byte-identical:
 * `classifyAgentExecutionCall` is consumed, never modified, and no grammar is
 * re-implemented here. Saved-selection addressing stays an ordinal slot —
 * never a name, never an id (`docs/AUTOMATION.md`, "Agent Saved-Selection
 * Loads") — and no stored entry's name passes through this module at all.
 */

/**
 * The canonical goal sentence for one saved-selection slot — exactly the
 * phrasing `agentExecutionPolicy.savedSelection.test.ts` pins as accepted.
 * Bounds come from the wire contract, never hand-written digits. Returns
 * `null` outside the addressable range so no caller can mint a sentence the
 * policy would refuse on slot bounds.
 */
export function agentRegionBriefSlotPhraseV1(slot: number): string | null {
  if (
    !Number.isSafeInteger(slot) ||
    slot < AGENT_SAVED_SELECTION_MIN_SLOT_V1 ||
    slot > AGENT_SAVED_SELECTION_MAX_SLOT_V1
  )
    return null;
  return `Load saved selection ${slot.toString()}.`;
}

/**
 * Append the canonical phrase for `slot` to the operator's goal.
 *
 * Append, never replace: every byte the person typed survives, in order (the
 * one liberty is that trailing whitespace collapses into the join, matching
 * the clarifier chips). The join forces a sentence boundary when the text
 * does not already end at one, because the policy's direct-command check only
 * accepts a verb that starts the goal, follows terminal punctuation, or
 * follows "then" — `Brighten the sky Load saved selection 2.` is refused
 * while `Brighten the sky. Load saved selection 2.` is accepted. Returns
 * `null` for an unaddressable slot.
 */
export function appendAgentRegionBriefPhraseV1(
  goal: string,
  slot: number,
): string | null {
  const phrase = agentRegionBriefSlotPhraseV1(slot);
  if (phrase === null) return null;
  const trimmed = goal.trimEnd();
  if (trimmed.length === 0) return phrase;
  return /[.!?;\n]$/u.test(trimmed)
    ? `${trimmed} ${phrase}`
    : `${trimmed}. ${phrase}`;
}

/**
 * What the settled goal currently says about saved-selection slots:
 *
 * - `none` — the goal names no slot this module can see.
 * - `bound` — the run policy accepts a plain load of each listed slot under
 *   this goal, as written.
 * - `unproven` — the goal contains the canonical sentence for each listed
 *   slot, yet the policy refuses the goal as written (the operator's own
 *   surrounding prose — a question mark, a bare "without" — killed it).
 *
 * A `bound` verdict is a statement about goal *shape* only. It does not
 * promise the run will succeed, and it says nothing about whether the slot
 * holds the entry the person had in mind — occupancy and naming are the UI's
 * job, read live from the store beside this verdict.
 */
export type AgentRegionBriefBindingV1 =
  | Readonly<{ state: 'none' }>
  | Readonly<{ state: 'bound'; slots: readonly number[] }>
  | Readonly<{ state: 'unproven'; slots: readonly number[] }>;

const NONE_BINDING: AgentRegionBriefBindingV1 = Object.freeze({
  state: 'none' as const,
});

/**
 * Cheap pre-filter so ordinary goals never pay for a policy pass: both
 * accepted load verbs must be absent for an early exit. This is the one
 * pattern this module runs over the goal; the verdicts below come from the
 * real classifier, never from a re-implemented grammar.
 */
const LOAD_VERB_PREFILTER = /\b(?:load|restore)\b/u;

/**
 * One frozen synthetic status, shared by `basedOnStatus` and `status` in
 * every classification, with no live selection — proven sufficient for
 * `load-saved-selection` by the policy's own suite (the operation needs no
 * live selection). Holding both options to the same constant is what makes
 * the verdict provably about goal text and nothing else: the document fence,
 * provider authority, budget, and the live editor state all stay unproven at
 * compose time, and the UI copy must not claim otherwise.
 */
const SYNTHETIC_STATUS: AutomationEditorStatus = Object.freeze({
  activeLayer: Object.freeze({
    blendMode: 'normal',
    effectCount: 0,
    hasMask: false,
    id: 'layer-1',
    locked: false,
    name: 'Layer',
    opacity: 1,
    parentId: null,
    styleCount: 0,
    type: 'raster',
    visible: true,
  }),
  activeTool: 'move',
  automationExecution: Object.freeze({ available: true, mode: 'test-fifo' }),
  canRunRecipes: true,
  colors: Object.freeze({ background: '#ffffff', foreground: '#000000' }),
  document: Object.freeze({
    dpi: 72,
    height: 100,
    id: 'region-brief-synthetic',
    name: 'Synthetic',
    revision: 1,
    width: 100,
  }),
  effectComparison: Object.freeze({
    active: false,
    enabled: false,
    peek: false,
    split: 0.5,
  }),
  experienceMode: 'essentials',
  hasDocument: true,
  guides: Object.freeze({ count: 0, snapping: false, visible: false }),
  history: Object.freeze({ redoCount: 0, undoCount: 0 }),
  memory: Object.freeze({ bytes: 0, label: '0 B' }),
  recipes: Object.freeze({ builtIn: 0, custom: 0, total: 0 }),
  saveStatus: 'Saved',
  selection: null,
  structure: Object.freeze({
    effectCount: 0,
    groupCount: 0,
    hiddenLayerCount: 0,
    layerCount: 1,
    lockedLayerCount: 0,
    maskCount: 0,
    statusText: '1 layer',
    styleCount: 0,
    visibleLayerCount: 1,
  }),
  viewport: Object.freeze({ panX: 0, panY: 0, zoom: 1 }),
});

/** The policy's own answer: would a plain load of `slot` be admitted here? */
function slotBindsUnderGoal(goal: string, slot: number): boolean {
  return (
    classifyAgentExecutionCall(
      {
        arguments: { operation: 'load-saved-selection', slot },
        name: 'gimpshop.manage_selection',
      },
      { basedOnStatus: SYNTHETIC_STATUS, goal, status: SYNTHETIC_STATUS },
    ).code === 'allowed_selection'
  );
}

/**
 * Whether the goal contains the canonical sentence for `slot` (case-blind,
 * terminal period optional, and never matching a longer ordinal such as
 * `21` when asked about `2`). A plain string search on purpose: this detects
 * only the sentence this module itself mints, so the `unproven` state names
 * exactly the phrase whose standalone acceptance the policy suite pins. It
 * decides nothing — the refusal it reports came from the classifier above.
 */
function goalContainsCanonicalPhrase(
  loweredGoal: string,
  slot: number,
): boolean {
  const phrase = agentRegionBriefSlotPhraseV1(slot);
  if (phrase === null) return false;
  const stem = phrase.slice(0, phrase.length - 1).toLocaleLowerCase('en-US');
  for (
    let index = loweredGoal.indexOf(stem);
    index !== -1;
    index = loweredGoal.indexOf(stem, index + 1)
  ) {
    const next = loweredGoal.charAt(index + stem.length);
    if (next === '' || next < '0' || next > '9') return true;
  }
  return false;
}

/**
 * Ask the shipped policy — never a pattern match — what this goal binds.
 *
 * `bound` and `unproven` cannot coexist: every refusal that leaves a
 * canonical sentence unaccepted (a question mark, a negative token, a meta
 * instruction) kills the whole goal for every slot, so when any slot binds,
 * no canonical sentence present in the goal is refused.
 */
export function inspectAgentRegionBriefBindingV1(
  goal: string,
): AgentRegionBriefBindingV1 {
  const lowered = goal.toLocaleLowerCase('en-US');
  if (!LOAD_VERB_PREFILTER.test(lowered)) return NONE_BINDING;
  const bound: number[] = [];
  const named: number[] = [];
  for (
    let slot = AGENT_SAVED_SELECTION_MIN_SLOT_V1;
    slot <= AGENT_SAVED_SELECTION_MAX_SLOT_V1;
    slot += 1
  ) {
    if (slotBindsUnderGoal(goal, slot)) bound.push(slot);
    else if (goalContainsCanonicalPhrase(lowered, slot)) named.push(slot);
  }
  if (bound.length > 0)
    return Object.freeze({ slots: Object.freeze(bound), state: 'bound' as const });
  if (named.length > 0)
    return Object.freeze({
      slots: Object.freeze(named),
      state: 'unproven' as const,
    });
  return NONE_BINDING;
}
