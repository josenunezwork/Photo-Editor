import { countNoun } from '@/lib/shell/copyFormat';
import type { CatalogueFindingKind } from './catalogueFindings';

export const CATALOGUE_CHECK_COPY = {
  title: 'Catalogue Check',
  storefront: 'Storefront',
  findings: 'Findings',
  before: 'Before',
  after: 'After',
  comparison: 'Look results',
  view: 'Catalogue view',
  select: 'Select These',
  makeConsistent: 'Make These Consistent…',
  cancel: 'Cancel Check',
  resume: 'Resume Check',
  stopped: 'Check paused.',
  partialFindings: 'Findings may change as more photos are checked.',
  noFindings: 'No groups of photos stand out.',
  progress: (count: number, total: number) => `Checking ${count} of ${countNoun(total, 'photo')}…`,
  match: 'These photos already look like a set.',
  summary: (matched: number, checked: number, different: number) =>
    `${matched} of ${countNoun(checked, 'photo')} already match each other. ${different} stand out.`,
  unavailable: (count: number) => `${countNoun(count, 'photo')} could not be checked.`,
  noResultPreview: 'Preview unavailable',
  groups: {
    background: 'Background is not plain white',
    'small-product': 'Product is small in the frame',
    'edge-to-edge': 'Product fills the frame edge to edge',
    'off-centre': 'Off-centre',
    dark: 'Darker than the rest',
    light: 'Lighter than the rest',
    shape: 'Different shape from most',
    'small-photo': 'Small photos (under 1000 px)',
    'corner-logo': 'Corner logo detected',
    busy: 'More than one product or a busy scene',
  } satisfies Record<CatalogueFindingKind, string>,
} as const;
