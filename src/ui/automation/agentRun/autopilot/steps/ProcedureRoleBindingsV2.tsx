import { useEffect, useId, useRef } from 'react';
import { countNoun } from '@/lib/shell/copyFormat';
import { REVIEWED_PROCEDURE_NO_DOCUMENT_COPY } from './reviewedProcedureSharedCopy';

type ProcedureRoleBindingLayerTypeV2 = 'raster' | 'text' | 'group' | 'adjustment';
const CANDIDATE_TOKEN = /^candidate-(?:[1-9][0-9]{0,2})$/;
const ROLE_KEY = /^[a-z][a-z0-9-]{0,31}$/;
const LAYER_TYPES = new Set<ProcedureRoleBindingLayerTypeV2>(['raster', 'text', 'group', 'adjustment']);
const MAX_CANDIDATE_TOKEN = 256;

/**
 * A normalized, review-only description of one local layer candidate.
 *
 * `candidateToken` is an opaque, short-lived UI token (for example,
 * `candidate-2`). It is the only candidate value emitted by this component;
 * editor IDs, handles, digests, and bindings are deliberately absent.
 */
export interface ProcedureRoleBindingCandidateV2 {
  readonly candidateToken: string;
  readonly layerName: string;
  readonly layerType: ProcedureRoleBindingLayerTypeV2;
  /** A reviewer-readable root-or-parent path, never a local object identity. */
  readonly reviewPath: string;
  /** The human-readable occurrence among otherwise similar candidates. */
  readonly ordinal: number;
  readonly locked: boolean;
  /** Why this candidate cannot be chosen, when it is unavailable. */
  readonly unavailableReason?: string;
}

export interface ProcedureRoleBindingRoleV2 {
  /** Symbolic procedure role, used only in callback arguments. */
  readonly roleKey: string;
  readonly label: string;
  /** Types this symbolic role permits; candidates are never coerced to fit. */
  readonly accepts: readonly ProcedureRoleBindingLayerTypeV2[];
  readonly candidates: readonly ProcedureRoleBindingCandidateV2[];
}

export interface ProcedureRoleBindingsV2Props {
  readonly roles: readonly ProcedureRoleBindingRoleV2[];
  /** Symbolic-role to opaque-candidate-token selections. */
  readonly selections: Readonly<Record<string, string | undefined>>;
  /** A changed signal represents a newly imported, unconfirmed procedure. */
  readonly initialImportSignal?: string | number;
  readonly stale?: boolean;
  readonly confirmed?: boolean;
  readonly disabled?: boolean;
  /** Parent-owned lock while an executed review checkpoint is still live. */
  readonly liveReviewCheckpoint?: boolean;
  readonly onSelect: (roleKey: string, candidateToken: string) => void;
  readonly onConfirm: () => void;
  readonly onChangeBindings: () => void;
}

function candidateReviewLabel(candidate: ProcedureRoleBindingCandidateV2, compatible: boolean): string {
  const type = candidate.layerType.slice(0, 1).toUpperCase() + candidate.layerType.slice(1);
  const state = !compatible
    ? 'Incompatible with this role'
    : candidate.unavailableReason
      ? candidate.unavailableReason
      : candidate.locked
      ? 'Locked'
      : 'Available';
  return `${candidate.layerName} — ${type}; ${candidate.reviewPath}; candidate ${candidate.ordinal}; ${state}`;
}

function validCandidateToken(token: string): boolean {
  if (!CANDIDATE_TOKEN.test(token)) return false;
  const ordinal = Number(token.slice('candidate-'.length));
  return Number.isSafeInteger(ordinal) && ordinal >= 1 && ordinal <= MAX_CANDIDATE_TOKEN;
}

function validCandidate(candidate: ProcedureRoleBindingCandidateV2): boolean {
  return validCandidateToken(candidate.candidateToken) && LAYER_TYPES.has(candidate.layerType);
}

/** Copy own data indexes before approval logic touches a caller-owned array. */
export function copyProcedureRoleBindingValuesV2<T>(source: readonly T[]): T[] {
  const output: T[] = [];
  Object.setPrototypeOf(output, null);
  for (let index = 0; index < source.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(source, String(index));
    if (descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value')) Array.prototype.push.call(output, descriptor.value as T);
  }
  return output;
}

function hasAcceptedType(accepts: readonly ProcedureRoleBindingLayerTypeV2[], type: ProcedureRoleBindingLayerTypeV2): boolean {
  for (let index = 0; index < accepts.length; index += 1) if (accepts[index] === type) return true;
  return false;
}

function candidateIsCompatible(role: ProcedureRoleBindingRoleV2, candidate: ProcedureRoleBindingCandidateV2): boolean {
  return hasAcceptedType(role.accepts, candidate.layerType);
}

function candidateIsSelectable(role: ProcedureRoleBindingRoleV2, candidate: ProcedureRoleBindingCandidateV2): boolean {
  return validCandidate(candidate) && candidateIsCompatible(role, candidate) && !candidate.locked && !candidate.unavailableReason;
}

type BindingIssue = 'missing' | 'unknown' | 'duplicate' | 'locked' | 'unavailable' | 'incompatible';

function matchingCandidate(candidates: readonly ProcedureRoleBindingCandidateV2[], token: string): ProcedureRoleBindingCandidateV2 | null {
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    if (candidate && candidate.candidateToken === token && validCandidate(candidate)) return candidate;
  }
  return null;
}

function roleSelectionIssue(
  role: ProcedureRoleBindingRoleV2,
  selected: string | undefined,
  selectedTokens: ReadonlySet<string>,
): BindingIssue | null {
  if (!selected) return 'missing';
  if (!validCandidateToken(selected)) return 'unknown';
  const candidate = matchingCandidate(role.candidates, selected);
  if (!candidate) return 'unknown';
  if (candidate.locked) return 'locked';
  if (candidate.unavailableReason) return 'unavailable';
  if (!hasAcceptedType(role.accepts, candidate.layerType)) return 'incompatible';
  if (selectedTokens.has(selected)) return 'duplicate';
  return null;
}

function roleIsValid(role: ProcedureRoleBindingRoleV2): boolean {
  if (!ROLE_KEY.test(role.roleKey) || role.accepts.length < 1) return false;
  for (let index = 0; index < role.accepts.length; index += 1) if (!LAYER_TYPES.has(role.accepts[index])) return false;
  return true;
}

function bindingIssueMessage(issue: BindingIssue): string {
  switch (issue) {
    case 'missing': return 'Choose a layer for every role before confirming.';
    case 'unknown': return 'A selected layer is no longer a reviewed candidate. Choose it again before confirming.';
    case 'duplicate': return 'Each role must use a different layer before confirming.';
    case 'locked': return 'A selected layer is locked. Choose an unlocked layer before confirming.';
    case 'unavailable': return 'A selected layer is unavailable. Choose another layer before confirming.';
    case 'incompatible': return 'A selected layer is incompatible with its role. Choose a compatible layer before confirming.';
  }
}

function bindingStatus(bound: number, total: number, stale: boolean, confirmed: boolean, issue: BindingIssue | null): string {
  if (stale) return `${bound} of ${countNoun(total, 'role')} bound. Bindings are stale. Choose each layer again before confirming.`;
  if (confirmed) return `${bound} of ${countNoun(total, 'role')} bound. Role bindings confirmed.`;
  if (issue) return `${bound} of ${countNoun(total, 'role')} bound. ${bindingIssueMessage(issue)}`;
  return `${bound} of ${countNoun(total, 'role')} bound. Confirm Role Bindings.`;
}

/**
 * Controlled V2 role-binding fieldset. It only renders reviewer-safe labels
 * and sends symbolic role keys plus opaque candidate tokens back to its owner.
 */
export function ProcedureRoleBindingsV2({
  roles,
  selections,
  initialImportSignal,
  stale = false,
  confirmed = false,
  disabled = false,
  liveReviewCheckpoint = false,
  onSelect,
  onConfirm,
  onChangeBindings,
}: ProcedureRoleBindingsV2Props) {
  const selectRefs = useRef(new Map<string, HTMLSelectElement>());
  const statusRef = useRef<HTMLParagraphElement>(null);
  /** A signal is consumed only after a real unresolved select accepts focus. */
  const focusedImportSignal = useRef<string | number | undefined>(undefined);
  const rebindFocusPending = useRef(false);
  const idPrefix = `procedure-role-binding-${useId()}`;
  const selectedTokens = new Set<string>();
  const safeRoles = copyProcedureRoleBindingValuesV2(roles);
  const issues = copyProcedureRoleBindingValuesV2<BindingIssue | null>([]);
  let bound = 0;
  let firstIssue: BindingIssue | null = null;
  let hasValidRoles = true;
  for (let index = 0; index < safeRoles.length; index += 1) {
    const role = safeRoles[index]!;
    const selected = Object.hasOwn(selections, role.roleKey)
      ? selections[role.roleKey]
      : undefined;
    const nextIssue = roleSelectionIssue(role, selected, selectedTokens);
    Array.prototype.push.call(issues, nextIssue);
    if (!nextIssue && selected) { selectedTokens.add(selected); bound += 1; }
    if (!firstIssue && nextIssue) firstIssue = nextIssue;
    if (!roleIsValid(role)) hasValidRoles = false;
  }
  const canConfirm = !disabled && !stale && !confirmed && safeRoles.length > 0 && hasValidRoles && !firstIssue;
  const status = bindingStatus(bound, safeRoles.length, stale, confirmed, firstIssue);

  useEffect(() => {
    const importFocusPending = initialImportSignal !== undefined && focusedImportSignal.current !== initialImportSignal;
    if ((!importFocusPending && !rebindFocusPending.current) || stale) return;
    let unresolved: ProcedureRoleBindingRoleV2 | undefined;
    for (let index = 0; index < safeRoles.length; index += 1) {
      if (issues[index] !== null) { unresolved = safeRoles[index]; break; }
    }
    const select = unresolved ? selectRefs.current.get(unresolved.roleKey) : undefined;
    // Refs and candidates can arrive after the import signal. Do not consume
    // either request until the actual, enabled browser control accepted focus.
    if (!select || select.disabled) return;
    select.focus();
    if (select.ownerDocument.activeElement !== select) return;
    if (importFocusPending) focusedImportSignal.current = initialImportSignal;
    rebindFocusPending.current = false;
  }, [initialImportSignal, issues, liveReviewCheckpoint, safeRoles, selections, stale]);

  useEffect(() => {
    if (stale) statusRef.current?.focus();
  }, [stale]);

  const handleChangeBindings = () => {
    // The parent owns the stale/confirmed transition. Its next render retries
    // this request, so an async tracker/session cannot lose keyboard recovery.
    rebindFocusPending.current = true;
    onChangeBindings();
  };

  return (
    <fieldset className="rounded border border-border bg-input p-3" disabled={disabled}>
      <legend className="font-medium text-primary">Bind Layer Roles</legend>
      <p className="mt-1 text-[11px] leading-4 text-muted">
        Choose each layer yourself. Layer names are shown only for review and are never matched automatically.
      </p>
      <div className="mt-3 space-y-3">
        {(() => {
          const panels = copyProcedureRoleBindingValuesV2<JSX.Element>([]);
          for (let index = 0; index < safeRoles.length; index += 1) {
          const role = safeRoles[index]!;
          const descriptionId = `${idPrefix}-description-${index + 1}`;
          const availabilityId = `${idPrefix}-availability-${index + 1}`;
          const selectId = `${idPrefix}-select-${index + 1}`;
          const selected = Object.hasOwn(selections, role.roleKey)
            ? selections[role.roleKey] ?? ''
            : '';
          const validCandidates = copyProcedureRoleBindingValuesV2<ProcedureRoleBindingCandidateV2>([]);
          const selectableCandidates = copyProcedureRoleBindingValuesV2<ProcedureRoleBindingCandidateV2>([]);
          const candidates = copyProcedureRoleBindingValuesV2(role.candidates);
          for (let candidateIndex = 0; candidateIndex < candidates.length; candidateIndex += 1) {
            const candidate = candidates[candidateIndex]!;
            if (!validCandidate(candidate)) continue;
            Array.prototype.push.call(validCandidates, candidate);
            if (candidateIsSelectable(role, candidate)) Array.prototype.push.call(selectableCandidates, candidate);
          }
          const selectedCandidate = matchingCandidate(validCandidates, selected);
          const availabilityMessage = validCandidates.length === 0
            ? REVIEWED_PROCEDURE_NO_DOCUMENT_COPY
            : selectableCandidates.length === 0
              ? 'No compatible reviewed layer candidates are available for this role.'
              : null;
          const options = copyProcedureRoleBindingValuesV2<JSX.Element>([]);
          for (let candidateIndex = 0; candidateIndex < validCandidates.length; candidateIndex += 1) {
            const candidate = validCandidates[candidateIndex]!;
            Array.prototype.push.call(options, <option disabled={!candidateIsSelectable(role, candidate)} key={candidate.candidateToken} value={candidate.candidateToken}>{candidateReviewLabel(candidate, candidateIsCompatible(role, candidate))}</option>);
          }
          Array.prototype.push.call(panels,
            <div className="rounded border border-border bg-panel p-3" key={role.roleKey}>
              <label className="block text-[12px] font-medium text-primary" htmlFor={selectId}>
                {`Layer for “${role.label}” role`}
              </label>
              <p className="mt-1 text-[11px] leading-4 text-muted" id={descriptionId}>
                Select one reviewed layer candidate. This selection is explicit and is not inferred from the layer name.
              </p>
              <select
                aria-describedby={availabilityMessage ? `${descriptionId} ${availabilityId}` : descriptionId}
                className="focus-ring mt-2 min-h-11 w-full rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50"
                disabled={disabled || liveReviewCheckpoint || (confirmed && !stale) || !selectableCandidates.length}
                id={selectId}
                onChange={(event) => {
                  const candidateToken = event.currentTarget.value;
                  if (!ROLE_KEY.test(role.roleKey) || !validCandidateToken(candidateToken)) return;
                  const candidate = matchingCandidate(candidates, candidateToken);
                  if (candidate && candidateIsSelectable(role, candidate)) onSelect(role.roleKey, candidateToken);
                }}
                ref={(element) => {
                  if (element) selectRefs.current.set(role.roleKey, element);
                  else selectRefs.current.delete(role.roleKey);
                }}
                value={selected}
              >
                <option value="">Choose a layer</option>
                {options}
              </select>
              {availabilityMessage ? (
                <p className="mt-2 min-w-0 text-[11px] leading-4 text-muted [overflow-wrap:anywhere]" id={availabilityId}>
                  {availabilityMessage}
                </p>
              ) : selectedCandidate ? (
                <p className="mt-2 min-w-0 text-[11px] leading-4 text-secondary [overflow-wrap:anywhere]">
                  Selected layer: {candidateReviewLabel(selectedCandidate, candidateIsCompatible(role, selectedCandidate))}
                </p>
              ) : selected ? (
                <p className="mt-2 min-w-0 text-[11px] leading-4 text-muted [overflow-wrap:anywhere]">
                  Selected layer is no longer a reviewed candidate. Choose it again before confirming.
                </p>
              ) : null}
            </div>
          );
          }
          return panels;
        })()}
      </div>
      <p
        aria-atomic="true"
        aria-live="polite"
        className="mt-3 rounded border border-border bg-panel-raised px-3 py-2 text-[11px] leading-4 text-secondary"
        ref={statusRef}
        role="status"
        tabIndex={stale ? -1 : undefined}
      >
        {status}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {liveReviewCheckpoint ? (
          <p className="w-full min-w-0 text-[11px] leading-4 text-muted [overflow-wrap:anywhere]" id={`${idPrefix}-checkpoint-lock`}>
            A live review checkpoint must be completed or stopped before changing role bindings.
          </p>
        ) : null}
        {stale || confirmed ? (
          <button aria-describedby={liveReviewCheckpoint ? `${idPrefix}-checkpoint-lock` : undefined} className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50" disabled={disabled || liveReviewCheckpoint} onClick={handleChangeBindings} type="button">
            {stale ? 'Rebind Layer Roles' : 'Change Role Bindings'}
          </button>
        ) : (
          <button className="focus-ring min-h-11 rounded bg-accent-muted px-3 text-[12px] font-medium text-primary hover:bg-active disabled:cursor-not-allowed disabled:opacity-50" disabled={!canConfirm} onClick={onConfirm} type="button">
            Confirm Role Bindings
          </button>
        )}
      </div>
    </fieldset>
  );
}
