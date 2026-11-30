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
import type { LibraryDocumentRef } from '@/lib/library/types';
import { PROJECT_METHOD_REVIEW_COPY } from './projectMethodReviewCopy';
import { isMethodPointCutoutFailure } from '@/lib/automation/project/jobs/projectMethodTypes';
import { METHOD_CLIPPED_CONTACT } from '@/lib/automation/generalImage/methodLocalFraming';
import type { GeneralImageMethodNumberBinding } from '@/lib/automation/generalImage/methodRecipeTypes';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { PROJECT_METHOD_COPY } from '@/lib/automation/project/jobs/projectMethodCopy';
import type { Size } from '@/lib/marketplace/types';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import {
  PROJECT_METHODS_COPY,
  PROJECT_METHOD_NEED_CHECK_GROUPS,
  PROJECT_METHOD_SUBJECT_REASONS,
  projectMethodCapabilityReasonText,
  projectMethodReasonText,
} from './projectMethodsCopy';

export type ProjectMethodNeedCheckGroupKind = keyof typeof PROJECT_METHOD_NEED_CHECK_GROUPS;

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

export function formatNeedCheckCsv(
  groups: readonly ProjectMethodNeedCheckGroup[],
  photos: ReadonlyMap<string, LibraryDocumentRef>,
  terminal: boolean,
): string {
  const lines = ['filename,reason,width,height,suggested next step'];
  for (const group of groups) {
    for (const row of group.rows) {
      const photo = photos.get(row.documentRefId);
      const filename = photo?.originalHandle?.name
        ?? (photo?.source.kind === 'handle' ? photo.source.handle.name : undefined)
        ?? photo?.importedSnapshot?.sourceFilename
        ?? photo?.title
        ?? row.documentRefId;
      const size = row.failure?.sourceSize ?? photo;
      const reason = needCheckReason(row, group.kind, terminal);
      lines.push([
        filename, reason, size && size.width > 0 ? String(size.width) : '',
        size && size.height > 0 ? String(size.height) : '',
        terminal && canRetryNeedCheckCutout(row) ? PROJECT_METHOD_REVIEW_COPY.pointCutout : group.fix,
      ].map(cell => /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell).join(','));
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
  const normalized = normalizeNeedCheckLine(reason);
  if (!normalized) return null;
  if (
    group.kind !== 'capability-held'
    && (
      normalized === normalizeNeedCheckLine(group.title)
      || normalized === normalizeNeedCheckLine(group.fix)
      || getRedundantGroupCardReasons()[group.kind].has(reason)
    )
  ) {
    return null;
  }
  return reason;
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

export function canRetryNeedCheckCutout(row: ProjectMethodResultRow): boolean {
  const failure = row.failure;
  return row.state === 'needs-check' && !row.missing && !row.peerBusy && failure !== undefined
    && !failure.failedCapability && !failure.capabilityVerdicts?.some(verdict => !verdict.pass)
    && isMethodPointCutoutFailure(failure.failures);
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
      if (token === 'person-or-animal') return 'person-or-animal';
      if (token === 'mark-overlap') return 'logo-overlap';
      if (token === 'overlay-text') return 'overlay-text';
      if (token === 'margin-text') return 'margin-text';
      if (token === 'possible-overlay-text') return 'possible-overlay-text';
      if (token === 'edge-text-or-marks') return 'edge-text-or-marks';
      if (token === 'adjacent-text-or-marks') return 'adjacent-text-or-marks';
      if (token === 'detached-ink-islands') return 'background-check';
      if (token === 'mark-not-found' || token === 'logo-uncertain' || token === 'logo-differs' || token === 'logo-aspect-mismatch'
        || token === 'mark-not-on-plain-background' || token === 'mark-not-visible' || token === 'invalid-replacement-mark' || token === 'mark-check-failed') {
        return 'logo-check';
      }
      if (NO_PRODUCT_TOKENS.has(token)) return 'no-product-found';
      if (token === 'not-separated' && subjectRoute === 'busy-scene') return 'busy-background';
      if (OUTLINE_UNCERTAIN_TOKENS.has(token)) return 'outline-uncertain';
      if (token === 'stale-sample' || token === 'stale-subject-evidence' || token === 'stale-mark-evidence' || token === 'invalid-mark-evidence') {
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

  if (row.reason === PROJECT_METHOD_COPY.staleSource) return 'source-changed';
  if (row.reason === PROJECT_METHOD_COPY.markCheckFailed) return 'logo-check';
  if (row.reason === PROJECT_METHOD_COPY.unavailableSource || row.reason === PROJECT_METHOD_COPY.storageRefused) {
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
      const meta = PROJECT_METHOD_NEED_CHECK_GROUPS[bucket.kind];
      return {
        kind: bucket.kind,
        groupKey,
        title: meta.title,
        fix: bucket.kind === 'logo-overlap' ? logoOverlapFix : meta.fix,
        canRetryWithSettings: SETTINGS_RETRYABLE_GROUPS.has(bucket.kind),
        rows: ordered,
      };
    });
}
