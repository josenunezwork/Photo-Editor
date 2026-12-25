import type { Dispatch, SetStateAction } from 'react';
import { ChevronDown } from 'lucide-react';
import { clsx } from 'clsx';

import type { ExportMetadataPolicy } from '@/lib/export/exportFlowSettings';
import { EXPORT_METADATA_CHARACTER_LIMITS, type ExportMetadata } from '@/lib/export/metadata';
import { Select } from '@/ui/primitives';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { TEXT_AREA_CLASS, TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { EXPORT_FLOW_COPY } from './exportFlowCopy';

/** One Metadata section: what is kept, the privacy line, then (full form) the authorship fields. */
export function ExportMetadataSection({
  clearExportMetadata, deliveryMetadataSupported, exportMetadata, hasMetadata, metadataOpen, metadataPolicy,
  metadataStatusMessage, metadataSupportSummary, setMetadataOpen, setMetadataPolicy, sourceCurrent, updateExportMetadata,
}: {
  clearExportMetadata: () => void;
  deliveryMetadataSupported: boolean;
  exportMetadata: ExportMetadata;
  hasMetadata: boolean;
  metadataOpen: boolean;
  metadataPolicy: ExportMetadataPolicy;
  metadataStatusMessage: string;
  metadataSupportSummary: string;
  setMetadataOpen: Dispatch<SetStateAction<boolean>>;
  setMetadataPolicy: (policy: ExportMetadataPolicy) => void;
  sourceCurrent: boolean;
  updateExportMetadata: (field: keyof ExportMetadata, value: string) => void;
}) {
  return (
    <section
      className="space-y-2 text-[11px] leading-4 text-muted"
      data-export-metadata="true"
      data-export-metadata-supported={deliveryMetadataSupported ? 'true' : 'false'}
    >
      <div className="flex items-center justify-between gap-2">
        <span className={DIALOG_SECTION_LABEL_CLASS}>{EXPORT_FLOW_COPY.metadata}</span>
        <Select
          label={EXPORT_FLOW_COPY.metadata}
          onChange={(value) => setMetadataPolicy(value as ExportMetadataPolicy)}
          options={[
            // Keep and Strip location write the same fields; Keep shows only for a saved setting that chose it.
            ...(metadataPolicy === 'keep' ? [{ value: 'keep', label: EXPORT_FLOW_COPY.keep }] : []),
            { value: 'strip-location', label: EXPORT_FLOW_COPY.stripLocation },
            { value: 'strip-all', label: EXPORT_FLOW_COPY.stripAll },
          ]}
          value={metadataPolicy}
        />
      </div>
      <p>{EXPORT_FLOW_COPY.privacy}</p>
      <div className="overflow-hidden rounded-floating bg-control-fill">
      <button
        aria-controls="export-metadata-fields"
        aria-expanded={metadataOpen}
        className="focus-ring flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors duration-150 ease-pro hover:bg-control-fill-hover"
        onClick={() => setMetadataOpen((current) => !current)}
        type="button"
      >
        <span className="min-w-0">
          <span className="block text-[12px] font-medium text-primary">{EXPORT_FLOW_COPY.authorship}</span>
          <span
            aria-live="polite"
            className={clsx('mt-0.5 block text-[11px]', deliveryMetadataSupported ? 'text-secondary' : 'text-muted')}
            id="export-metadata-support"
          >
            {metadataSupportSummary}
          </span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className={clsx('h-4 w-4 shrink-0 text-muted transition-transform duration-150 ease-pro', metadataOpen && 'rotate-180')}
        />
      </button>
      <div
        className="space-y-2 border-t border-hairline px-3 py-3"
        hidden={!metadataOpen}
        id="export-metadata-fields"
      >
          <div className="flex items-start justify-between gap-3">
            <p className="text-[11px] leading-4 text-muted">
              PNG, JPEG, TIFF, and PDF carry entries; WebP, AVIF, and BMP do not.
            </p>
            <span className="sr-only" id="export-metadata-privacy">Empty fields add nothing. No location, camera details, or timestamps are added.</span>
            <button
              aria-description={hasMetadata ? undefined : 'No metadata to clear'}
              aria-disabled={!hasMetadata}
              className="btn btn-ghost focus-ring mo-press min-h-7 shrink-0 rounded px-2 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
              onClick={clearExportMetadata}
              type="button"
            >
              Clear Fields
            </button>
          </div>
          <span aria-live="polite" className="sr-only">{metadataStatusMessage}</span>
          <fieldset className="space-y-2" disabled={!sourceCurrent || !deliveryMetadataSupported}>
            <legend className="sr-only">Copyright and authorship metadata</legend>
            <label className="block">
              <span className="mb-1 block text-[12px] font-medium text-secondary">Author</span>
              <input
                aria-describedby="export-metadata-support export-metadata-privacy"
                className={TEXT_FIELD_CLASS.dialog}
                maxLength={EXPORT_METADATA_CHARACTER_LIMITS.author}
                onChange={(event) => updateExportMetadata('author', event.currentTarget.value)}
                placeholder="Photographer or creator name"
                value={exportMetadata.author ?? ''}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[12px] font-medium text-secondary">Copyright</span>
              <input
                aria-describedby="export-metadata-support export-metadata-privacy"
                className={TEXT_FIELD_CLASS.dialog}
                maxLength={EXPORT_METADATA_CHARACTER_LIMITS.copyright}
                onChange={(event) => updateExportMetadata('copyright', event.currentTarget.value)}
                placeholder="© 2026 Jane Smith"
                value={exportMetadata.copyright ?? ''}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[12px] font-medium text-secondary">Description</span>
              <textarea
                aria-describedby="export-metadata-support export-metadata-privacy"
                className={TEXT_AREA_CLASS.dialog + ' min-h-20 resize-y'}
                maxLength={EXPORT_METADATA_CHARACTER_LIMITS.description}
                onChange={(event) => updateExportMetadata('description', event.currentTarget.value)}
                placeholder="Describe the exported image"
                value={exportMetadata.description ?? ''}
              />
            </label>
          </fieldset>
      </div>
      </div>
    </section>
  );
}
