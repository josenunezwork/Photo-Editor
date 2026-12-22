import type { ArchiveLimitCode } from '@/lib/platform/archiveLimits';
import type { OversizedDocumentPlan } from '@/lib/project/oversizedDocument';
import { byteSizeAndLimit } from '@/lib/shell/byteFormat';
import { countNoun, dimensionText, shortenName } from '@/lib/shell/copyFormat';
import type { DialogFact } from '@/ui/primitives/dialogParts';

/** Everything the dialog says, as plain data: the store must not hold the plan, which keeps the file open. */
export interface OversizedFileReview {
  readonly copyName: string;
  readonly reason: string;
  readonly facts: readonly DialogFact[];
}

export interface SizeRefusal {
  readonly code: ArchiveLimitCode;
  readonly actual: number;
  readonly limit: number;
}

type PlanFacts = Pick<OversizedDocumentPlan, 'document' | 'pictures' | 'selectionLeftOut' | 'mayBeTooLargeToSave' | 'editingChangesSize' | 'warning'>;

function whyTooLarge({ code, actual, limit }: SizeRefusal): string {
  const [size, sizeLimit] = byteSizeAndLimit(actual, limit);
  if (code === 'entry-expanded-limit') return `One picture in it needs ${size}, above the ${sizeLimit} limit.`;
  // The reader stops at the entry that breaks the total, so only the limit is known then, not the whole size.
  if (code === 'total-expanded-limit') return `Unpacked, it is over the ${sizeLimit} limit.`;
  return `The file is ${size}, above the ${sizeLimit} limit.`;
}

function counts(plan: PlanFacts): { whole: number; reduced: number; empty: number; masks: number } {
  const of = (outcome: PlanFacts['pictures'][number]['outcome']) => plan.pictures.filter((picture) => picture.outcome === outcome).length;
  const [reduced, empty, masks] = [of('reduced'), of('empty'), of('mask-left-out')];
  return { whole: plan.document.layers.length - reduced - empty - masks, reduced, empty, masks };
}

export function oversizedFileReview(plan: PlanFacts, refusal: SizeRefusal): OversizedFileReview {
  const { whole } = counts(plan);
  const facts: DialogFact[] = [];
  if (whole > 0) facts.push({ label: `${countNoun(whole, 'layer')} unchanged`, tone: 'success' });
  // Before the layers: the list folds after five rows, and these concern the whole copy.
  if (plan.mayBeTooLargeToSave) facts.push({ label: 'May be too large to save as one project file. Image Size makes it smaller', tone: 'warn' });
  if (plan.editingChangesSize) facts.push({ label: 'Text and shapes on reduced layers change size if you edit them', tone: 'warn' });
  if (plan.selectionLeftOut) facts.push({ label: 'Selection', value: 'Left out', tone: 'danger' });
  if (plan.warning) facts.push({ label: plan.warning, tone: 'warn' });
  for (const { name: fullName, outcome, to } of plan.pictures) {
    // About two lines of the row beside the result.
    const name = shortenName(fullName, 40);
    if (outcome === 'reduced') {
      facts.push({ label: name, value: `Reduced to ${dimensionText(to.w, to.h)}`, tone: 'warn' });
    } else if (outcome === 'empty') facts.push({ label: name, value: 'Left empty', tone: 'danger' });
    else if (outcome === 'mask-left-out') facts.push({ label: name, value: 'Without its mask', tone: 'danger' });
  }
  return { copyName: plan.document.name, reason: whyTooLarge(refusal), facts };
}

export const OVERSIZED_FILE_COPY = {
  askTitle: 'This File Is Too Large to Open',
  askBody: (reason: string, copyName: string) =>
    `${reason} You can open what fits as a new document, “${copyName}”. The file itself won’t change.`,
  open: 'Open a Copy',
  detailsTitle: 'What Opened',
  detailsBody: (copyName: string) => `“${copyName}” is a copy of a file that was too large to open. The file itself hasn’t changed.`,
  list: 'What the copy holds',
  close: 'Close',
  showDetails: 'Show Details',
  /** Nothing in it fits, or it breaks a limit no copy can get around. */
  refused: (fileName: string) => `“${fileName}” is too large to open, even in part. The file is unchanged.`,
  noGraphicsMemory: (fileName: string) =>
    `“${fileName}” needs more graphics memory than this device has free. The file is unchanged. Close other documents, then open it again.`,
  opened(plan: PlanFacts): string {
    const { whole, reduced, empty, masks } = counts(plan);
    const parts = [
      whole > 0 ? `${countNoun(whole, 'layer')} unchanged` : '',
      reduced > 0 ? `${reduced.toLocaleString('en-US')} smaller` : '',
      empty > 0 ? `${empty.toLocaleString('en-US')} left empty` : '',
      masks > 0 ? `${masks.toLocaleString('en-US')} without ${masks === 1 ? 'its mask' : 'their masks'}` : '',
      plan.selectionLeftOut ? 'the selection left out' : '',
    ].filter(Boolean);
    return `Opened “${plan.document.name}”: ${parts.join(', ')}. It isn’t saved yet.`;
  },
} as const;
