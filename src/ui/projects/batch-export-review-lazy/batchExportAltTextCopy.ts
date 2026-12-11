import type { NameTemplateError, NameTemplateToken } from '@/lib/library/batchExportNameTemplate';

/** The parts an alt-text pattern can use: every name part except the Look name and the SKU position. */
export type AltTextToken = Exclude<NameTemplateToken, 'look' | 'position'>;

export const BATCH_EXPORT_ALT_TEXT_TOKENS: readonly AltTextToken[] = Object.freeze(['title', 'sku', 'seq', 'project', 'width', 'height']);

export const BATCH_EXPORT_ALT_TEXT_COPY = {
  label: 'Alt text',
  placeholder: '{title} on white',
  insertLabel: 'Insert into alt text',
  insertPrompt: 'Insert a part…',
  tokens: {
    title: 'Photo name',
    sku: 'SKU',
    seq: 'Sequence number',
    project: 'Project name',
    width: 'Width in pixels',
    height: 'Height in pixels',
  } satisfies Record<AltTextToken, string>,
  help: 'Adds an Alt Text column to the list. Leave it empty for no column.',
  firstRows: 'First rows',
  problem: (error: NameTemplateError) => {
    switch (error.kind) {
      case 'empty': return 'Type alt text, or insert a part.';
      case 'too-long': return 'Use 120 characters or fewer for the alt text pattern.';
      case 'unclosed-brace': return 'Each { in the alt text needs a matching }.';
      case 'unknown-token': return `${error.token} isn’t a part you can use in alt text. Choose one from Insert.`;
    }
  },
};
