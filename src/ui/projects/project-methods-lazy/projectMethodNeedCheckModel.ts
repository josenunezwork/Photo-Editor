/**
 * Groups review items that need a check by plain-word reason and orders near misses first.
 *
 * Contract: grouping and distance ranking read only recorded failure metadata and photo dimensions;
 * nothing here mutates a job item, stages a candidate or touches Keep/Undo state. Unknown reason
 * codes stay in the honest fallback group rather than guessing a specific cause.
 *
 * Pointer: threshold distance mirrors `thresholdDistance` in `scripts/catalogue/methodRun.ts`.
 */
import type { CapabilityOutputKind } from '@/lib/automation/generalImage/capability/capabilityProtocol';
import { projectMethodTargetCurrent, sameProjectMethodSourceHead, projectMethodTargetHead } from '@/lib/automation/project/jobs/projectMethodPlan';
import type { ProjectMethodScope, ProjectMethodSourceHead } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobItem } from '@/lib/automation/project/jobs/types';
import { PROJECT_METHOD_EXPORTED_FIX_KINDS, projectMethodFixHead, validFixedPhotoIds, type ProjectMethodFix } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { matchesProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import { groupDecisionRowKey, type GroupDecisionRead, type GroupDecisionRecord } from './projectMethodGroupDecisions';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { PROJECT_METHOD_REVIEW_COPY } from './projectMethodReviewCopy';
import { isMethodOutlineFailure, isMethodPersonFlagFailure, isMethodPointCutoutFailure } from '@/lib/automation/project/jobs/heldOutlineReceipt';
import { photoMeasurementSourceKey, reusablePhotoMeasurements } from '@/lib/library/photoMeasurementCache';
import { METHOD_CLIPPED_CONTACT } from '@/lib/automation/generalImage/methodLocalFraming';
import type { GeneralImageMethodNumberBinding } from '@/lib/automation/generalImage/methodRecipeTypes';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import {
  isProjectMethodStaleSourceReason, isProjectMethodStorageLimitReason, isProjectMethodStorageRefusedReason, PROJECT_METHOD_COPY,
  PROJECT_METHOD_LEGACY_REASONS,
} from '@/lib/automation/project/jobs/projectMethodCopy';
import type { Size } from '@/lib/marketplace/types';
import { ledgerAnswerStands } from '@/ui/projects/photoAnswers';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import {
  PROJECT_METHODS_COPY,
  PROJECT_METHOD_NEED_CHECK_GROUPS,
  PROJECT_METHOD_SUBJECT_REASONS,
  projectMethodCapabilityReasonText,
  projectMethodReasonText,
} from './projectMethodsCopy';
import { projectMethodShownReason } from './projectMethodStoredReason';
import { PROJECT_METHOD_STORAGE_FULL_GROUP } from './projectMethodStorageFullCopy';

export type ProjectMethodNeedCheckGroupKind = keyof typeof PROJECT_METHOD_NEED_CHECK_GROUPS | 'storage-full';

/** Shipping unedited originals does not answer "no room left", so that choice is never offered first there. */
export function needCheckDeliveryChoices(kind: ProjectMethodNeedCheckGroupKind): readonly ('original' | 'omit')[] {
  return kind === 'storage-full' ? ['omit', 'original'] : ['original', 'omit'];
}

export interface ProjectMethodNeedCheckCapabilityMeta {
  readonly capabilityId: string;
  readonly name: string;
  readonly outputKind: CapabilityOutputKind;
  readonly code: string;
}

export interface ProjectMethodNeedCheckGroup {
  readonly kind: ProjectMethodNeedCheckGroupKind;
  /** Stable React key and identifier (`kind` for built-in groups, `'capability-held:<capabilityId>'` per step). */
  readonly groupKey: string;
  readonly title: string;
  readonly fix: string;
  /** True when changing look settings (size, shape, margin, background or flush edges) can address this reason. */
  readonly canRetryWithSettings: boolean;
  /** Populated when `kind === 'capability-held'`. */
  readonly capability?: ProjectMethodNeedCheckCapabilityMeta;
  readonly rows: readonly ProjectMethodResultRow[];
}

const SETTINGS_RETRYABLE_GROUPS = new Set<ProjectMethodNeedCheckGroupKind>([
  'would-enlarge',
  'cropped-at-edge',
  'framing-check',
  'background-check',
  'tone-check',
  'output-size-check',
  'logo-overlap',
  'logo-check',
  'source-changed',
  'not-processed',
  'capability-held',
  'other-check',
]);

/** Groups whose hold reason is transient, storage-limited, unfinished, or source-edited, so re-running the same Look can resolve them. */
export const SAME_LOOK_RETRYABLE_GROUPS: ReadonlySet<ProjectMethodNeedCheckGroupKind> = new Set<ProjectMethodNeedCheckGroupKind>([
  'source-unreadable',
  'storage-full',
  'not-processed',
  'uncertain',
  'source-changed',
]);

/** Eligible photo IDs (unique, in group order) that can be re-run with the same saved Look from Review. */
export function sameLookRetryIds(
  group: Pick<ProjectMethodNeedCheckGroup, 'kind' | 'rows'>,
  eligiblePhotoIds: ReadonlySet<string>,
): readonly string[] {
  if (!SAME_LOOK_RETRYABLE_GROUPS.has(group.kind)) return [];
  return [...new Set(group.rows.map(row => row.documentRefId).filter(id => eligiblePhotoIds.has(id)))];
}

type RedundantGroupCardReasons = Readonly<Record<ProjectMethodNeedCheckGroupKind, ReadonlySet<string>>>;

let cachedRedundantGroupCardReasons: RedundantGroupCardReasons | null = null;

function getRedundantGroupCardReasons(): RedundantGroupCardReasons {
  if (cachedRedundantGroupCardReasons) return cachedRedundantGroupCardReasons;
  cachedRedundantGroupCardReasons = {
    'would-enlarge': new Set([
      projectMethodReasonText(['source-enlargement-required']),
      PROJECT_METHODS_COPY.sampleWouldEnlarge,
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    'cropped-at-edge': new Set([
      PROJECT_METHOD_SUBJECT_REASONS.cropped,
      projectMethodReasonText(['mask touches the edge']),
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    'framing-check': new Set([
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    'background-check': new Set([
      projectMethodReasonText(['background-residual:outside-method-threshold']),
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    'tone-check': new Set([
      projectMethodReasonText(['tone-clipping:outside-method-threshold']),
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    'output-size-check': new Set([
      projectMethodReasonText(['output-size:outside-method-threshold']),
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    'busy-background': new Set([
      PROJECT_METHOD_SUBJECT_REASONS.busy,
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    'low-contrast': new Set([
      PROJECT_METHOD_SUBJECT_REASONS.lowContrast,
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    'multiple-products': new Set([
      PROJECT_METHOD_SUBJECT_REASONS.multiple,
      projectMethodReasonText(['multiple products']),
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    'outline-uncertain': new Set([
      projectMethodReasonText(['matte-confidence-too-low']),
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    'ragged-edge': new Set([PROJECT_METHODS_COPY.checkFailed, 'Needs check']),
    'no-product-found': new Set([
      projectMethodReasonText(['no-subject']),
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    'person-or-animal': new Set([
      projectMethodReasonText(['person-or-animal']),
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    'logo-overlap': new Set([
      projectMethodReasonText(['mark-overlap']),
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    'overlay-text': new Set([
      projectMethodReasonText(['overlay-text']),
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    'margin-text': new Set([
      projectMethodReasonText(['margin-text']),
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    'words-and-pictures': new Set([
      projectMethodReasonText(['words-and-pictures']),
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    'possible-overlay-text': new Set([
      projectMethodReasonText(['possible-overlay-text']),
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    'edge-text-or-marks': new Set([
      projectMethodReasonText(['edge-text-or-marks']),
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    'adjacent-text-or-marks': new Set([
      projectMethodReasonText(['adjacent-text-or-marks']),
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    'logo-check': new Set([
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    'source-changed': new Set([
      projectMethodReasonText(['stale-subject-evidence']),
      projectMethodReasonText(['stale-sample']),
      PROJECT_METHOD_COPY.staleSource,
      PROJECT_METHOD_LEGACY_REASONS.staleSource,
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    'not-processed': new Set([
      PROJECT_METHODS_COPY.notProcessed,
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    'source-unreadable': new Set([
      PROJECT_METHODS_COPY.noResult,
      projectMethodReasonText(['source-unavailable']),
      projectMethodReasonText(['internal-method-error']),
      PROJECT_METHOD_COPY.unavailableSource,
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    'storage-full': new Set([
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    uncertain: new Set([
      PROJECT_METHODS_COPY.uncertain,
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
    'peer-busy': new Set([
      PROJECT_METHODS_COPY.peerBusy,
    ]),
    'capability-held': new Set(),
    'other-check': new Set([
      PROJECT_METHODS_COPY.checkFailed,
      'Needs check',
    ]),
  };
  return cachedRedundantGroupCardReasons;
}

function normalizeNeedCheckLine(value: string): string {
  return value.trim().replace(/[.…]+$/u, '').toLowerCase();
}

/**
 * Neutralizes spreadsheet formula triggers (`=`, `+`, `-`, `@`, `\t`, `\r`, including after leading
 * whitespace) with a leading `'` inside RFC 4180 quotes, matching `quoteCsvCell` in
 * `batchExportSettings.ts`, while keeping non-formula cells byte-identical to existing CSV exports.
 * Kept local to `project-methods-lazy` so it does not pull the `batch-export-review` chunk in.
 */
export function escapeNeedCheckCsvCell(value: string): string {
  if (/^[\s]*[=+@\t\r-]/u.test(value)) {
    return `"'${value.replaceAll('"', '""')}"`;
  }
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function formatNeedCheckCsv(
  groups: readonly ProjectMethodNeedCheckGroup[],
  photos: ReadonlyMap<string, LibraryDocumentRef>,
  terminal: boolean,
  /**
   * What Review knows beyond the rows: the Look and the project's method photos. Given, the click-the-product step is
   * named only where Review offers that button; left out (callers that cannot say), today's wording stands.
   */
  review?: { readonly lookDefinition: { readonly schema: string } | null | undefined; readonly eligiblePhotoIds: ReadonlySet<string> },
): string {
  const lines = [['filename', 'reason', 'width', 'height', 'suggested next step'].map(escapeNeedCheckCsvCell).join(',')];
  for (const group of groups) {
    for (const row of group.rows) {
      const photo = photos.get(row.documentRefId);
      const filename = photo?.originalHandle?.name
        // A kept folder photo's original is `originalFolder`; its file name is the path's last segment.
        ?? (photo?.originalFolder ? photo.originalFolder.path.split('/').pop() || undefined : undefined)
        ?? (photo?.source.kind === 'handle' ? photo.source.handle.name : undefined)
        // A photo still linked live to its folder has its file name only in `source.path`.
        ?? (photo?.source.kind === 'folder' ? photo.source.path.split('/').pop()?.trim() || undefined : undefined)
        ?? photo?.importedSnapshot?.sourceFilename
        ?? photo?.title
        ?? row.documentRefId;
      const size = row.failure?.sourceSize ?? photo;
      const reason = needCheckReason(row, group.kind, terminal);
      lines.push([
        filename, reason, size && size.width > 0 ? String(size.width) : '',
        size && size.height > 0 ? String(size.height) : '',
        (review
          ? canPointCutoutFix(row, needCheckPlainBackground(photo), terminal, review.lookDefinition, review.eligiblePhotoIds.has(row.documentRefId))
          : terminal && canRetryNeedCheckCutout(row, needCheckPlainBackground(photo))) ? PROJECT_METHOD_REVIEW_COPY.pointCutout : group.fix,
      ].map(escapeNeedCheckCsvCell).join(','));
    }
  }
  return lines.join('\r\n') + '\r\n';
}

function needCheckReason(row: ProjectMethodResultRow, kind: ProjectMethodNeedCheckGroupKind, terminal: boolean): string {
  if (row.state === 'stale') return PROJECT_METHODS_COPY.stalePhoto;
  if (kind === 'capability-held' && row.state === 'needs-check' && !row.peerBusy && !row.missing) {
    const specific = projectMethodCapabilityReasonText(row.failure);
    if (specific) return specific;
  }
  return row.peerBusy ? PROJECT_METHODS_COPY.peerBusy : row.missing ? PROJECT_METHODS_COPY.noResult
    : row.state === 'uncertain' ? PROJECT_METHODS_COPY.uncertain
      : row.state === 'needs-check' ? row.reason ?? PROJECT_METHODS_COPY.checkFailed
        : terminal ? PROJECT_METHODS_COPY.notProcessed
          : row.state === 'running' ? PROJECT_METHODS_COPY.processing : PROJECT_METHODS_COPY.waiting;
}

/**
 * Per-card note under the thumbnail, or `null` when it merely repeats the group's
 * own heading/fix or the generic explanation shared by every photo in that group.
 */
export function needCheckCardDetail(
  row: ProjectMethodResultRow,
  group: Pick<ProjectMethodNeedCheckGroup, 'kind' | 'title' | 'fix'>,
  terminal: boolean,
): string | null {
  if (row.state === 'stale') return PROJECT_METHODS_COPY.stalePhoto;
  const reason = needCheckReason(row, group.kind, terminal);
  if (group.kind === 'capability-held' && row.state === 'needs-check' && !row.peerBusy && !row.missing) {
    return reason.trim() || null;
  }
  if (repeatsGroup(reason, group)) return null;
  const shown = row.state === 'needs-check' && reason === row.reason ? projectMethodShownReason(row).text : reason;
  return repeatsGroup(shown, group) ? null : shown;
}

/** True when a card's line would only say again what its group already says, or nothing. */
function repeatsGroup(line: string, group: Pick<ProjectMethodNeedCheckGroup, 'kind' | 'title' | 'fix'>): boolean {
  const normalized = normalizeNeedCheckLine(line);
  return !normalized || (group.kind !== 'capability-held' && (
    normalized === normalizeNeedCheckLine(group.title)
    || normalized === normalizeNeedCheckLine(group.fix)
    || getRedundantGroupCardReasons()[group.kind].has(line)
  ));
}

/** The saved text behind a card's neutral sentence, for its Details; `null` when the card or its group already says it. */
export function needCheckStoredReason(row: ProjectMethodResultRow, group: Pick<ProjectMethodNeedCheckGroup, 'kind' | 'title' | 'fix'>): string | null {
  if (row.state !== 'needs-check' || row.peerBusy || row.missing || !row.reason || repeatsGroup(row.reason, group)) return null;
  return projectMethodShownReason(row).stored;
}

const OUTLINE_UNCERTAIN_TOKENS = new Set([
  'not-separated',
  'matte-confidence-unavailable',
  'matte-confidence-too-low',
  'edge-disagreement',
  'model-unsure',
  'split-subject',
  'contradicts-classical-mask',
  'implausible-subject-size',
  'admitted-matte-required',
]);

/** Whether the hold is about the product's outline alone, so a person who shows the product answers it. */
export function canShowNeedCheckProduct({ state, missing, peerBusy, failure }: ProjectMethodResultRow): boolean {
  return state === 'needs-check' && !missing && !peerBusy && failure !== undefined && !failure.failedCapability
    && !failure.capabilityVerdicts?.some(verdict => !verdict.pass) && isMethodOutlineFailure(failure.failures);
}

/**
 * Whether the person can retry the cutout by clicking the product. A person-or-pet flag is offered only on a plain
 * backdrop, where a click can pick the product as Ask's "Choose the Product" does; on a busy or unmeasured photo it
 * stays a lifestyle photo to set aside. `plainBackground` is the photo's saved measurement (`needCheckPlainBackground`).
 */
export function canRetryNeedCheckCutout(row: ProjectMethodResultRow, plainBackground = false): boolean {
  const failure = row.failure;
  return row.state === 'needs-check' && !row.missing && !row.peerBusy && failure !== undefined
    && !failure.failedCapability && !failure.capabilityVerdicts?.some(verdict => !verdict.pass)
    && isMethodPointCutoutFailure(failure.failures)
    && (!isMethodPersonFlagFailure(failure.failures) || (plainBackground && failure.subjectRoute !== 'busy-scene'));
}

/**
 * Whether Review offers the click-the-product button on a photo, and so whether anything else may send a person there:
 * the cut-out is one a click could retry, the run has ended, the Look is a `general-image-method-v6` Look and the photo
 * is still one of the project's method photos. Review, the check strip and the need-a-check list all read this.
 */
export function canPointCutoutFix(
  row: ProjectMethodResultRow,
  plainBackground: boolean,
  terminal: boolean,
  lookDefinition: { readonly schema: string } | null | undefined,
  eligible: boolean,
): boolean {
  return terminal && lookDefinition?.schema === 'general-image-method-v6' && eligible
    && canRetryNeedCheckCutout(row, plainBackground);
}

/**
 * Whether the photo's saved measurement found a plain backdrop. Linked files can change outside the editor, so only a
 * snapshot whose measurement still matches it counts (the rule the Looks screen reads, `cachedProjectLookMeasurements`).
 */
export function needCheckPlainBackground(ref: LibraryDocumentRef | undefined): boolean {
  if (!ref || ref.source.kind !== 'snapshot') return false;
  const key = photoMeasurementSourceKey(ref);
  return reusablePhotoMeasurements(ref.photoMeasurements, key, key)
    && ref.photoMeasurements.evidence.subject?.method === 'plain-background';
}

const NO_PRODUCT_TOKENS = new Set([
  'no-subject',
  'empty-subject',
  'subject-prompt-not-found',
  'subject-evidence-unavailable',
]);

const UNREADABLE_TOKENS = new Set([
  'source-resource-limit',
  'unsupported-source-intake',
  'source-unavailable',
  'execution-time-limit',
  'internal-method-error',
]);

const TONE_TOKENS = new Set([
  'comparable-tone-evidence-unavailable',
  'reference-white-point-unavailable',
  'reference-tone-cap-exceeded',
]);

export function classifyNeedCheckRow(row: ProjectMethodResultRow): ProjectMethodNeedCheckGroupKind {
  if (row.peerBusy) return 'peer-busy';
  if (row.state === 'stale') return 'source-changed';
  if (row.state === 'uncertain') return 'uncertain';
  if (row.missing) return 'source-unreadable';
  if (row.state === 'pending' || row.state === 'running') return 'not-processed';

  const failures = row.failure?.failures ?? [];
  const subjectRoute = row.failure?.subjectRoute;
  if (row.failure?.failedCapability || row.failure?.capabilityVerdicts?.some(v => !v.pass)) return 'capability-held';
  if (failures.length === 1 && failures[0] === 'not-separated' && subjectRoute === 'busy-scene') {
    return 'busy-background';
  }
  for (const failure of failures) {
    // Guard capability tokens before splitting or regexes so a step's human name can never
    // be misclassified as a built-in `multiple-products` or `busy-background` failure.
    if (failure.startsWith('capability-')) return 'capability-held';
    for (const token of failure.split('; ').reverse()) {
      if (token === 'source-enlargement-required') return 'would-enlarge';
      if (token === 'cropped-at-source-frame') return 'cropped-at-edge';
      if (token === 'more-than-one-product' || token === 'incomplete-pair') return 'multiple-products';
      if (token === 'words-and-pictures') return 'words-and-pictures';
      if (token === 'person-or-animal') return 'person-or-animal';
      if (token === 'mark-overlap') return 'logo-overlap';
      if (token === 'overlay-text') return 'overlay-text';
      if (token === 'margin-text') return 'margin-text';
      if (token === 'possible-overlay-text') return 'possible-overlay-text';
      if (token === 'edge-text-or-marks') return 'edge-text-or-marks';
      if (token === 'adjacent-text-or-marks') return 'adjacent-text-or-marks';
      if (token === 'detached-ink-islands') return 'background-check';
      if (token === 'mark-not-found' || token === 'logo-uncertain' || token === 'logo-differs' || token === 'logo-aspect-mismatch'
        || token === 'mark-not-on-plain-background' || token === 'mark-not-visible' || token === 'invalid-replacement-mark' || token === 'mark-check-failed'
        || token === 'logo-residual') {
        return 'logo-check';
      }
      if (NO_PRODUCT_TOKENS.has(token)) return 'no-product-found';
      // A quiet studio backdrop the product blends into: its cause is tone, not clutter, so it never joins a busy room.
      if (token === 'low-contrast') return 'low-contrast';
      if (token === 'not-separated' && subjectRoute === 'busy-scene') return 'busy-background';
      if (token === 'outline-ragged' || token === 'part-torn') return 'ragged-edge';
      if (OUTLINE_UNCERTAIN_TOKENS.has(token)) return 'outline-uncertain';
      if (token === 'stale-sample' || token === 'stale-subject-evidence' || token === 'stale-mark-evidence' || token === 'invalid-mark-evidence'
        || token === 'stale-source') {
        return 'source-changed';
      }
      if (UNREADABLE_TOKENS.has(token)) return 'source-unreadable';
      if (TONE_TOKENS.has(token)) return 'tone-check';
    }
    const metric = failure.split(':')[0]!;
    if (metric === 'subject-position' || metric === 'subject-fill' || metric === 'source-preservation') return 'framing-check';
    if (metric === 'background-evenness' || metric === 'background-residual') return 'background-check';
    if (metric === 'tone-clipping') return 'tone-check';
    if (metric === 'output-size') return 'output-size-check';
    if (/^mask covers/.test(failure)) return 'outline-uncertain';
    if (/^mask touches/.test(failure)) return 'cropped-at-edge';
    if (/busy/.test(failure)) return 'busy-background';
    if (/multiple|several|ambiguous/.test(failure)) return 'multiple-products';
  }

  if (isProjectMethodStaleSourceReason(row.reason)) return 'source-changed';
  if (isProjectMethodStorageLimitReason(row.reason)) return 'storage-full';
  if (row.reason === PROJECT_METHOD_COPY.markCheckFailed) return 'logo-check';
  if (row.reason === PROJECT_METHOD_COPY.unavailableSource || isProjectMethodStorageRefusedReason(row.reason)) {
    return 'source-unreadable';
  }
  return 'other-check';
}

function resolveParameters(
  definition: GeneralImageMethodDefinition | null | undefined,
  parameters: Readonly<Record<string, number | boolean | string>> | undefined,
): ReadonlyMap<string, number | boolean | string> {
  const resolved = new Map<string, number | boolean | string>();
  if (!definition || definition.schema !== 'general-image-method-v6') return resolved;
  for (const parameter of definition.parameters) {
    const value = parameters && Object.hasOwn(parameters, parameter.name) ? parameters[parameter.name]! : parameter.default;
    resolved.set(parameter.name, value);
  }
  return resolved;
}

function resolveNumberBinding(
  binding: GeneralImageMethodNumberBinding,
  resolved: ReadonlyMap<string, number | boolean | string>,
): number | null {
  if (typeof binding === 'number') return Number.isFinite(binding) ? binding : null;
  const value = resolved.get(binding.parameter);
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function canvasEnlargement(source: Size | undefined, target: Size | undefined): number | null {
  if (!source || !target || source.width <= 0 || source.height <= 0) return null;
  const scale = Math.max(target.width / source.width, target.height / source.height);
  return Number.isFinite(scale) && scale > 1 ? scale : null;
}

/** Normalized distance from passing where a measurement exists; smaller means a nearer miss. */
export function needCheckRowDistance(
  row: ProjectMethodResultRow,
  options: {
    readonly lookDefinition?: GeneralImageMethodDefinition | null;
    readonly parameters?: Readonly<Record<string, number | boolean | string>>;
    readonly photoSize?: Size;
  } = {},
): number | null {
  const { failure } = row;
  if (!failure) return null;
  const definition = options.lookDefinition?.schema === 'general-image-method-v6' ? options.lookDefinition : null;
  const resolved = resolveParameters(definition, options.parameters);

  if (definition && failure.checks?.length) {
    const failedRequired = failure.checks.filter(check => check.required && check.status !== 'pass');
    if (failedRequired.length > 0) {
      let distance = 0;
      let complete = true;
      for (const check of failedRequired) {
        const spec = definition.artifact.checks.find(item => item.metric === check.metric);
        if (!spec || check.value === null) {
          complete = false;
          break;
        }
        const binding = 'maximum' in spec ? spec.maximum : 'tolerance' in spec ? spec.tolerance : 0;
        const threshold = resolveNumberBinding(binding, resolved);
        if (threshold === null) {
          complete = false;
          break;
        }
        distance = Math.max(distance, Math.max(0, check.value - threshold) / Math.max(Math.abs(threshold), 0.000001));
      }
      if (complete) return distance;
    }
  }

  if (failure.failures.some(item => item.includes('source-enlargement-required'))) {
    const scale = canvasEnlargement(failure.sourceSize ?? options.photoSize, definition?.artifact.targetProfile);
    if (scale !== null) return scale - 1;
  }

  if (failure.failures.some(item => item.includes('cropped-at-source-frame'))
    && typeof failure.borderContact === 'number' && failure.borderContact > METHOD_CLIPPED_CONTACT) {
    return (failure.borderContact - METHOD_CLIPPED_CONTACT) / METHOD_CLIPPED_CONTACT;
  }

  if (definition && failure.failures.some(item => item.includes('matte-confidence-too-low'))
    && typeof failure.subjectConfidence === 'number') {
    const helper = definition.artifact.helpers.find(item => item.op === 'cutout-subject');
    const minimum = helper ? resolveNumberBinding(helper.minimumConfidence, resolved) : null;
    if (minimum !== null && minimum > 0 && failure.subjectConfidence < minimum) {
      return (minimum - failure.subjectConfidence) / minimum;
    }
  }

  for (const text of failure.failures) {
    const high = /^mask covers ([0-9.]+) of the frame \(> ([0-9.]+)\)/.exec(text);
    if (high) {
      const observed = Number(high[1]), limit = Number(high[2]);
      if (Number.isFinite(observed) && Number.isFinite(limit) && limit > 0 && observed > limit) {
        return (observed - limit) / limit;
      }
    }
    const low = /^mask covers ([0-9.]+) of the frame \(< ([0-9.]+)\)/.exec(text);
    if (low) {
      const observed = Number(low[1]), limit = Number(low[2]);
      if (Number.isFinite(observed) && Number.isFinite(limit) && limit > 0 && observed < limit) {
        return (limit - observed) / limit;
      }
    }
  }

  return null;
}

function resolveCapabilityMeta(row: ProjectMethodResultRow): ProjectMethodNeedCheckCapabilityMeta {
  const failed = row.failure?.failedCapability;
  if (failed) {
    return {
      capabilityId: failed.capabilityId,
      name: failed.name,
      outputKind: failed.outputKind,
      code: failed.code,
    };
  }
  const failedVerdict = row.failure?.capabilityVerdicts?.find(v => !v.pass);
  if (failedVerdict) {
    return {
      capabilityId: failedVerdict.capabilityId,
      name: failedVerdict.name,
      outputKind: 'verdict',
      code: `capability-verdict:${failedVerdict.name}`,
    };
  }
  const token = row.failure?.failures.find(f => f.startsWith('capability-')) ?? 'capability-execution-failed';
  if (token.startsWith('capability-verdict:')) {
    const stepName = token.slice('capability-verdict:'.length).trim() || 'Step';
    return { capabilityId: `verdict:${stepName}`, name: stepName, outputKind: 'verdict', code: token };
  }
  if (token === 'capability-mask-touched-product' || token === 'capability-mask-not-on-plain-background') {
    return { capabilityId: 'exclusion-mask', name: 'Clean margin', outputKind: 'exclusion-mask', code: token };
  }
  if (token.startsWith('capability-subject-mask:')) {
    return { capabilityId: 'subject-mask', name: 'Product cutout', outputKind: 'subject-mask', code: token };
  }
  if (token === 'capability-measurement-out-of-range') {
    return { capabilityId: 'measurement', name: 'Range check', outputKind: 'measurement', code: token };
  }
  return { capabilityId: 'capability', name: 'Step', outputKind: 'verdict', code: token };
}

function capabilityGroupFix(meta: ProjectMethodNeedCheckCapabilityMeta): string {
  if (
    meta.outputKind === 'verdict'
    && (meta.code === 'capability-verdict' || meta.code.startsWith('capability-verdict:') || meta.code === 'verdict-hold')
  ) {
    return PROJECT_METHODS_COPY.heldByStepVerdictFix;
  }
  if (
    meta.outputKind === 'exclusion-mask'
    && (meta.code === 'capability-mask-touched-product' || meta.code === 'capability-mask-not-on-plain-background')
  ) {
    return PROJECT_METHODS_COPY.heldByStepMaskGuardFix;
  }
  if (meta.outputKind === 'subject-mask' && meta.code.startsWith('capability-subject-mask:')) {
    return PROJECT_METHODS_COPY.heldByStepSubjectGuardFix;
  }
  if (meta.outputKind === 'measurement' && meta.code === 'capability-measurement-out-of-range') {
    return PROJECT_METHODS_COPY.heldByStepMeasureFix;
  }
  return PROJECT_METHODS_COPY.heldByStepLimitFix;
}

export function groupNeedCheckRows(
  rows: readonly ProjectMethodResultRow[],
  options: {
    readonly lookDefinition?: GeneralImageMethodDefinition | null;
    readonly parameters?: Readonly<Record<string, number | boolean | string>>;
    readonly photoSizes?: ReadonlyMap<string, Size>;
  } = {},
): readonly ProjectMethodNeedCheckGroup[] {
  const definition = options.lookDefinition;
  const logoPolicy = definition?.schema === 'general-image-method-v6' ? definition.artifact.logos?.policy : undefined;
  // methodLocalRunner checks removal overlap in the original before it plans the margin.
  const logoOverlapFix = logoPolicy === 'replace' ? PROJECT_METHODS_COPY.logoOverlapWiderMargin
    : logoPolicy === 'remove' ? PROJECT_METHODS_COPY.logoOverlapInspectOriginal
      : PROJECT_METHOD_NEED_CHECK_GROUPS['logo-overlap'].fix;
  const buckets = new Map<string, {
    kind: ProjectMethodNeedCheckGroupKind;
    capability?: ProjectMethodNeedCheckCapabilityMeta;
    firstOrdinal: number;
    entries: { row: ProjectMethodResultRow; distance: number | null }[];
  }>();

  for (const row of rows) {
    const kind = classifyNeedCheckRow(row);
    const capability = kind === 'capability-held' ? resolveCapabilityMeta(row) : undefined;
    const groupKey = capability ? `capability-held:${capability.capabilityId}` : kind;
    const distance = needCheckRowDistance(row, {
      lookDefinition: options.lookDefinition,
      parameters: options.parameters,
      photoSize: options.photoSizes?.get(row.documentRefId),
    });
    const existing = buckets.get(groupKey);
    if (existing) {
      existing.entries.push({ row, distance });
    } else {
      buckets.set(groupKey, {
        kind,
        ...(capability ? { capability } : {}),
        firstOrdinal: row.ordinal,
        entries: [{ row, distance }],
      });
    }
  }

  return [...buckets.entries()]
    .sort(([, left], [, right]) => {
      // Keep `other-check` behind named `capability-held` groups so step-attributed holds surface first.
      const leftOther = left.kind === 'other-check' ? 1 : 0;
      const rightOther = right.kind === 'other-check' ? 1 : 0;
      if (left.kind === 'capability-held' && right.kind === 'other-check') return -1;
      if (left.kind === 'other-check' && right.kind === 'capability-held') return 1;
      return right.entries.length - left.entries.length
        || leftOther - rightOther
        || left.firstOrdinal - right.firstOrdinal;
    })
    .map(([groupKey, bucket]) => {
      const ordered = [...bucket.entries]
        .sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity) || a.row.ordinal - b.row.ordinal)
        .map(entry => entry.row);
      if (bucket.kind === 'capability-held' && bucket.capability) {
        return {
          kind: 'capability-held',
          groupKey,
          title: PROJECT_METHODS_COPY.heldByStepTitle(bucket.capability.name),
          fix: capabilityGroupFix(bucket.capability),
          canRetryWithSettings: SETTINGS_RETRYABLE_GROUPS.has('capability-held'),
          capability: bucket.capability,
          rows: ordered,
        };
      }
      const meta = bucket.kind === 'storage-full' ? PROJECT_METHOD_STORAGE_FULL_GROUP : PROJECT_METHOD_NEED_CHECK_GROUPS[bucket.kind];
      // `storageLimit(0)` ends after the opening sentence; a non-zero other-runs figure appends a second sentence.
      const storageFullFix = bucket.kind === 'storage-full'
        ? (ordered.some(row => isProjectMethodStorageLimitReason(row.reason) && row.reason !== PROJECT_METHOD_COPY.storageLimit(0))
          ? PROJECT_METHOD_STORAGE_FULL_GROUP.fix
          : PROJECT_METHOD_STORAGE_FULL_GROUP.fixThisRun)
        : null;
      return {
        kind: bucket.kind,
        groupKey,
        title: meta.title,
        fix: bucket.kind === 'logo-overlap' ? logoOverlapFix : (storageFullFix ?? meta.fix),
        canRetryWithSettings: SETTINGS_RETRYABLE_GROUPS.has(bucket.kind),
        rows: ordered,
      };
    });
}


interface NeedCheckDecisionContext {
  readonly project: LibraryProject;
  readonly scope: ProjectMethodScope | undefined;
  readonly terminal: boolean;
}

export interface ResolvedNeedCheckRow {
  readonly row: ProjectMethodResultRow;
  readonly record: GroupDecisionRecord;
}

function uniquePhotoRefs(project: LibraryProject): Map<string, LibraryDocumentRef | null> {
  const refs = new Map<string, LibraryDocumentRef | null>();
  for (const ref of project.documents) refs.set(ref.id, refs.has(ref.id) ? null : ref);
  return refs;
}

export function splitNeedCheckDecisions(
  rows: readonly ProjectMethodResultRow[],
  decisions: GroupDecisionRead,
  { project, scope, terminal }: NeedCheckDecisionContext,
) {
  const unresolved: ProjectMethodResultRow[] = [];
  const original: ResolvedNeedCheckRow[] = [];
  const omit: ResolvedNeedCheckRow[] = [];
  const eligible = new Set<ProjectMethodResultRow>();
  let notCurrentCount = 0;
  if (!terminal || !scope) return { unresolved: rows, original, omit, eligible, notCurrentCount };
  const refs = uniquePhotoRefs(project);
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.documentRefId, (counts.get(row.documentRefId) ?? 0) + 1);

  for (const row of rows) {
    const target = scope.targets[row.ordinal];
    const ref = refs.get(row.documentRefId);
    const current = Boolean(ref && target && target.documentRefId === row.documentRefId && row.recordedHead
      && counts.get(row.documentRefId) === 1
      && sameProjectMethodSourceHead(row.recordedHead, projectMethodTargetHead(target))
      && projectMethodTargetCurrent({ ...project, documents: [ref] }, scope, target));
    const isCheck = row.state === 'needs-check' || row.state === 'uncertain';
    if (row.staleLook || row.peerBusy || row.missing || !isCheck || !current) {
      if (row.state === 'stale' || isCheck && !current) notCurrentCount++;
      unresolved.push(row);
      continue;
    }
    eligible.add(row);
    const record = decisions.ok ? decisions.records.get(groupDecisionRowKey(row)) : undefined;
    if (!record || !row.recordedHead || !sameProjectMethodSourceHead(record.recordedHead, row.recordedHead)) {
      unresolved.push(row);
    } else {
      (record.kind === 'original' ? original : omit).push({ row, record });
    }
  }
  return { unresolved, original, omit, eligible, notCurrentCount };
}

interface ReviewedDeliveryPhoto {
  readonly ref: LibraryDocumentRef;
  readonly head: ProjectMethodSourceHead;
  readonly disposition: { readonly keptOperation: string } | { readonly originalDecision: number };
}

/** The person's Fix ledger records for one job, read as they were when the export was captured. */
export interface ReviewedDeliveryFixes {
  readonly jobId: string;
  readonly fixes: readonly ProjectMethodFix[];
  /** `projectMethodRunEndedAt` of the job. */
  readonly endedAt: number;
}

/**
 * Whether a ledger record about `row` still counts in its own run. A Use the Original on a photo that still needs a
 * check, or on a Ready card, goes by the project page's rule (`ledgerAnswerStands`): not once it was taken back or the
 * run made a result after it, nor while Review's decisions cannot be read. Every other record counts as it is.
 */
export function ledgerFixStands(fix: ProjectMethodFix, row: ProjectMethodResultRow, decisions: GroupDecisionRead, endedAt: number): boolean {
  const held = row.state === 'needs-check' || row.state === 'uncertain';
  if (fix.kind !== 'original' || row.staleLook || row.peerBusy || row.missing || !(held || row.state === 'changed')) return true;
  if (!decisions.ok) return false;
  const decision = held && row.recordedHead ? decisions.records.get(groupDecisionRowKey(row)) : undefined;
  return decision?.kind === 'original' && sameProjectMethodSourceHead(decision.recordedHead, row.recordedHead!)
    || ledgerAnswerStands(fix.decidedAt, { ready: !held, madeAt: row.madeAt ?? -Infinity, endedAt });
}

interface DeliveryChoice {
  readonly kind: 'original' | 'omit';
  readonly decidedAt: number;
  readonly head: ProjectMethodSourceHead;
  /** True when a Fix ledger record, not a group decision, made this choice. */
  readonly fromLedger: boolean;
}

type NeedCheckPartition = ReturnType<typeof splitNeedCheckDecisions>;

/**
 * Ledger `original` and `left-out` records that still describe the photo: the record is for this job, its ordinal's
 * target is this photo, the photo still has the head the fix finished on, and the run's recorded head is the
 * target's head and still current. Anything else is ignored, as the ledger's own head rule requires, and so is a
 * record that no longer counts (`ledgerFixStands`). So is one whose result is gone from the run: Full Review lists
 * that photo as needing a check, whatever was decided about it.
 */
function currentLedgerChoices(
  project: LibraryProject,
  scope: ProjectMethodScope,
  refById: ReadonlyMap<string, LibraryDocumentRef | null>,
  rows: readonly ProjectMethodResultRow[],
  decisions: GroupDecisionRead,
  { jobId, fixes, endedAt }: ReviewedDeliveryFixes,
): Map<string, DeliveryChoice> {
  const choices = new Map<string, DeliveryChoice>();
  const rowByOrdinal = new Map(rows.map(row => [row.ordinal, row]));
  for (const fix of fixes) {
    if (fix.jobId !== jobId || (fix.kind !== 'original' && fix.kind !== 'left-out')) continue;
    const row = rowByOrdinal.get(fix.ordinal);
    if (row?.missing || row?.documentRefId === fix.documentRefId && !ledgerFixStands(fix, row, decisions, endedAt)) continue;
    const target = scope.targets[fix.ordinal];
    const ref = refById.get(fix.documentRefId);
    const head = ref && projectMethodFixHead(ref);
    if (!target || !ref || !head || target.documentRefId !== fix.documentRefId
      || head.tileDocumentId !== fix.fixedHead.tileDocumentId || head.revisionAtAdd !== fix.fixedHead.revisionAtAdd
      || head.versionCount !== fix.fixedHead.versionCount) continue;
    const targetHead = projectMethodTargetHead(target);
    if (fix.recordedHead.tileDocumentId !== targetHead.headTileDocumentId
      || fix.recordedHead.revisionAtAdd !== targetHead.revisionAtAdd || fix.recordedHead.versionCount !== targetHead.versionCount
      || !projectMethodTargetCurrent({ ...project, documents: [ref] }, scope, target)) continue;
    const previous = choices.get(fix.documentRefId);
    if (previous && previous.decidedAt >= fix.decidedAt) continue;
    choices.set(fix.documentRefId, {
      kind: fix.kind === 'original' ? 'original' : 'omit', decidedAt: fix.decidedAt, head: targetHead, fromLedger: true,
    });
  }
  return choices;
}

/**
 * Photos a valid Fix ledger `original` record would deliver unedited, after the same head checks and the same
 * newer-than-the-group-decision rule `captureReviewedDelivery` applies. Review uses it to decide whether the
 * export button shows and which originals it passes on; the page's check queue, to leave out photos already settled.
 */
export function ledgerDeliveryOriginalIds(
  project: LibraryProject,
  scope: ProjectMethodScope,
  rows: readonly ProjectMethodResultRow[],
  decisions: GroupDecisionRead,
  partition: Pick<NeedCheckPartition, 'original' | 'omit'>,
  ledger: ReviewedDeliveryFixes,
): readonly string[] {
  if (!ledger.fixes.length || project.createdAt !== scope.projectCreatedAt) return [];
  const groupAt = new Map([...partition.original, ...partition.omit].map(entry => [entry.row.documentRefId, entry.record.decidedAt]));
  const choices = currentLedgerChoices(project, scope, uniquePhotoRefs(project), rows, decisions, ledger);
  return [...choices].filter(([id, choice]) => choice.kind === 'original' && (!groupAt.has(id) || choice.decidedAt > groupAt.get(id)!)).map(([id]) => id);
}

/**
 * Captures what a reviewed export delivers: kept results plus unedited originals. Originals come from the group
 * decisions (`originalIds`) and, for photos with no newer group decision, from Fix ledger `original` records; a
 * ledger `left-out` omits its photo. When a photo has both a group decision and a ledger record, the one with the
 * later `decidedAt` (both are stamped from the clock when the person chose) wins; a tie keeps the group decision.
 * Without ledger records this is exactly the group-decision delivery.
 */
export function captureReviewedDelivery(
  project: LibraryProject,
  scope: ProjectMethodScope,
  items: readonly AutomationJobItem[],
  rows: readonly ProjectMethodResultRow[],
  decisions: GroupDecisionRead,
  keptIds: readonly string[],
  originalIds: readonly string[],
  ledger?: ReviewedDeliveryFixes,
): readonly ReviewedDeliveryPhoto[] | null {
  if (project.createdAt !== scope.projectCreatedAt || !decisions.ok) return null;
  const partition = splitNeedCheckDecisions(rows, decisions, { project, scope, terminal: true });
  const resolved = new Map([...partition.original, ...partition.omit].map(entry => [entry.row.documentRefId, entry]));
  const refById = uniquePhotoRefs(project);
  const targetOrdinals = new Map(scope.targets.map((target, ordinal) => [target.documentRefId, ordinal]));
  const itemsByOrdinal = new Map(items.map(item => [item.ordinal, item]));
  if (itemsByOrdinal.size !== items.length || targetOrdinals.size !== scope.targets.length) return null;
  const photos = new Map<string, ReviewedDeliveryPhoto>();
  const ledgerChoices = ledger?.fixes.length ? currentLedgerChoices(project, scope, refById, rows, decisions, ledger) : new Map<string, DeliveryChoice>();

  for (const id of new Set(keptIds)) {
    const ordinal = targetOrdinals.get(id);
    const ref = refById.get(id);
    const item = ordinal === undefined ? undefined : itemsByOrdinal.get(ordinal);
    const target = ordinal === undefined ? undefined : scope.targets[ordinal];
    const keep = item?.methodKeep;
    const receipt = keep?.publication;
    if (!ref || !target || item?.documentRefId !== id || !item.methodResult
      || keep?.state !== 'kept' || !receipt || !receipt.operationId || receipt.operationId !== keep.operationId
      || ref.source.kind !== 'snapshot' || ref.versions?.length !== target.versionCount + 1
      || !matchesProjectPhotoHead(ref, { tileDocumentId: receipt.headTileDocumentId, revisionAtAdd: receipt.documentRevision })
      || !ref.versions.some(version => version.id === receipt.versionId && version.tileDocumentId === receipt.priorHeadTileDocumentId)) return null;
    photos.set(id, {
      ref,
      head: { headTileDocumentId: receipt.headTileDocumentId, revisionAtAdd: receipt.documentRevision, versionCount: ref.versions.length },
      disposition: { keptOperation: receipt.operationId },
    });
  }
  /** The ledger's choice for this photo when it is newer than the group decision (if any). */
  const ledgerWins = (id: string) => {
    const choice = ledgerChoices.get(id);
    const group = resolved.get(id)?.record;
    return choice && (!group || choice.decidedAt > group.decidedAt) ? choice : undefined;
  };
  for (const id of new Set(originalIds)) {
    const newer = ledgerWins(id);
    if (newer) {
      if (newer.kind === 'original' && !photos.has(id) && refById.get(id)) {
        photos.set(id, { ref: refById.get(id)!, head: newer.head, disposition: { originalDecision: newer.decidedAt } });
      }
      continue;
    }
    const entry = resolved.get(id);
    const ref = refById.get(id);
    if (!entry || entry.record.kind === 'omit' || !ref || photos.has(id)) return null;
    photos.set(id, { ref, head: entry.record.recordedHead, disposition: { originalDecision: entry.record.decidedAt } });
  }
  for (const id of ledgerChoices.keys()) {
    const choice = ledgerWins(id);
    const ref = refById.get(id);
    if (!choice || choice.kind !== 'original' || !ref || photos.has(id) || originalIds.includes(id)) continue;
    photos.set(id, { ref, head: choice.head, disposition: { originalDecision: choice.decidedAt } });
  }
  return photos.size > 0 ? [...photos.values()] : null;
}

export function sameReviewedDelivery(
  captured: readonly ReviewedDeliveryPhoto[],
  current: readonly ReviewedDeliveryPhoto[],
): boolean {
  return captured.length === current.length && captured.every((photo, index) => {
    const fresh = current[index];
    if (!fresh || fresh.ref.id !== photo.ref.id || !sameProjectMethodSourceHead(fresh.head, photo.head)) return false;
    return 'keptOperation' in photo.disposition
      ? 'keptOperation' in fresh.disposition && fresh.disposition.keptOperation === photo.disposition.keptOperation
      : 'originalDecision' in fresh.disposition && fresh.disposition.originalDecision === photo.disposition.originalDecision;
  });
}

/**
 * Splits out the photos the person edited after the run and chose to keep that edit for. Only photos the run
 * reported as changed since (`source-changed`) with a valid hand or Ask fix leave the checks; every other row,
 * group and order is returned as it was. A fix stays valid only while the photo still has the head it had when
 * the person kept the edit, so a later change brings the photo back.
 */
export function splitFixedByYou(
  rows: readonly ProjectMethodResultRow[],
  fixes: readonly ProjectMethodFix[],
  project: Pick<LibraryProject, 'documents'>,
  jobId: string,
): { readonly rest: readonly ProjectMethodResultRow[]; readonly fixed: readonly ProjectMethodResultRow[] } {
  if (!fixes.length) return { rest: rows, fixed: [] };
  const changed = new Map(rows.filter(row => classifyNeedCheckRow(row) === 'source-changed')
    .map(row => [`${row.ordinal}:${row.documentRefId}`, row]));
  const mine = fixes.filter(fix => fix.jobId === jobId && changed.has(`${fix.ordinal}:${fix.documentRefId}`));
  const valid = validFixedPhotoIds(project.documents as readonly LibraryDocumentRef[], mine, PROJECT_METHOD_EXPORTED_FIX_KINDS);
  const fixedKeys = new Set(mine.filter(fix => valid.has(fix.documentRefId)).map(fix => `${fix.ordinal}:${fix.documentRefId}`));
  if (!fixedKeys.size) return { rest: rows, fixed: [] };
  return {
    rest: rows.filter(row => !fixedKeys.has(`${row.ordinal}:${row.documentRefId}`)),
    fixed: rows.filter(row => fixedKeys.has(`${row.ordinal}:${row.documentRefId}`)),
  };
}
