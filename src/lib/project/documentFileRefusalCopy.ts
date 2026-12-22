import type { ArchiveLimitCode } from '@/lib/platform/archiveLimits';
import { byteSizeAndLimit } from '@/lib/shell/byteFormat';
import { countNoun } from '@/lib/shell/copyFormat';

import { DocumentFileRefusal } from './documentFileRefusal';

/** Deepest group nesting the PSD and OpenRaster readers accept, so also the deepest their writers may produce. */
export const MAX_FILE_GROUP_NESTING = 64;

interface ArchiveLimitFacts {
  readonly code: ArchiveLimitCode;
  readonly actual: number;
  readonly limit: number;
}

function whatIsTooLarge({ code, actual, limit }: ArchiveLimitFacts): string {
  if (code === 'entry-count-limit') {
    return `The file would hold ${countNoun(actual, 'part')}, above the limit of ${limit.toLocaleString('en-US')}.`;
  }
  const [size, sizeLimit] = byteSizeAndLimit(actual, limit);
  if (code === 'entry-expanded-limit') return `One layer or mask needs ${size}, above the ${sizeLimit} limit.`;
  if (code === 'total-expanded-limit') return `Its layers and masks need ${size}, above the ${sizeLimit} limit.`;
  return `The file would be ${size}, above the ${sizeLimit} limit.`;
}

/**
 * What makes the file smaller. Image Size, not Canvas Size: a smaller canvas keeps every layer's hidden pixels. Merging
 * cannot shrink a document that is already one layer, so a size limit always names Image Size too.
 */
const remedy = ({ code }: ArchiveLimitFacts): string => {
  if (code === 'entry-count-limit') return 'Merge or delete some layers';
  return code === 'entry-expanded-limit'
    ? 'Make the document smaller with Image Size'
    : 'Make the document smaller with Image Size, or merge or delete some layers';
};

export const documentFileRefusalCopy = {
  projectTooLarge: (facts: ArchiveLimitFacts) =>
    `This document is too large to save as a project file that opens again. ${whatIsTooLarge(facts)} Nothing was saved. ${remedy(facts)}, then save again.`,
  projectUnreadable: 'This document has details a project file could not be opened with again, so nothing was saved. Your edits are still open. Export an image to keep the picture.',
  openRasterTooLarge: (facts: ArchiveLimitFacts) =>
    `This document is too large to export as an OpenRaster file that opens again. ${whatIsTooLarge(facts)} No download was requested. ${remedy(facts)}, then try again.`,
  /** A flattened file holds only the finished picture, so merging layers would change nothing. */
  flattenedOpenRasterTooLarge: ({ actual, limit }: ArchiveLimitFacts) => {
    const [size, sizeLimit] = byteSizeAndLimit(actual, limit);
    return `This picture is too large to export as an OpenRaster file that opens again. It needs ${size}, above the ${sizeLimit} limit. No download was requested. Make the document smaller with Image Size, then try again.`;
  },
  openRasterTooManyLayers: (limit: number) =>
    `This document has too many layers and groups to export as OpenRaster. The limit is ${limit.toLocaleString('en-US')}. No download was requested. Merge or delete some layers, then try again.`,
  groupsTooDeep: (format: 'PSD' | 'OpenRaster') =>
    `This document has groups inside groups more than ${MAX_FILE_GROUP_NESTING.toString()} deep, and a ${format} file nested that deep could not be opened again. No download was requested. Ungroup some layers, then try again.`,
} as const;

/** Refuses an export whose groups nest deeper than its reader accepts. `children` maps a group id to its direct layers. */
export function assertGroupNestingReadable(
  children: ReadonlyMap<string | null, readonly { readonly id: string; readonly type: string }[]>,
  format: 'PSD' | 'OpenRaster',
): void {
  let level = (children.get(null) ?? []).filter((layer) => layer.type === 'group');
  for (let depth = 1; level.length > 0; depth += 1) {
    if (depth > MAX_FILE_GROUP_NESTING) throw new DocumentFileRefusal('content', documentFileRefusalCopy.groupsTooDeep(format));
    level = level.flatMap((group) => (children.get(group.id) ?? []).filter((layer) => layer.type === 'group'));
  }
}
