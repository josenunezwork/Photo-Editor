import {
  batchExportFormatCarriesFileMetadata,
  MAX_BATCH_EXPORT_FILE_AUTHOR_LENGTH,
  MAX_BATCH_EXPORT_FILE_COPYRIGHT_LENGTH,
  type BatchExportFormat,
} from '@/lib/library/batchExportSettings';

import { BATCH_EXPORT_REVIEW_COPY } from './batchExportReviewCopy';

const COPY = BATCH_EXPORT_REVIEW_COPY.fileMetadata;

export interface ExportFileMetadataValues {
  readonly fileAuthor?: string;
  readonly fileCopyright?: string;
}

/** The draft with one field set as typed, or removed when empty, so an untouched draft keeps main's shape. */
export function withExportFileMetadataField<T extends ExportFileMetadataValues>(
  draft: T, field: keyof ExportFileMetadataValues, value: string,
): T {
  const { [field]: _previous, ...rest } = draft;
  return (value === '' ? rest : { ...rest, [field]: value }) as T;
}

/**
 * Optional Author and Copyright written into each exported file. Empty by default; a format that cannot carry them
 * keeps the typed values and says once that its files carry no copyright. One static line says alt text goes in too.
 */
export function ExportFileMetadataFields({
  id, format, values, onChange, labelClassName, fieldClassName, metaClassName,
}: {
  readonly id: string;
  readonly format: BatchExportFormat;
  readonly values: ExportFileMetadataValues;
  readonly onChange: (field: keyof ExportFileMetadataValues, value: string) => void;
  readonly labelClassName: string;
  readonly fieldClassName: string;
  readonly metaClassName: string;
}) {
  const carries = batchExportFormatCarriesFileMetadata(format);
  const typed = Boolean(values.fileAuthor?.trim() || values.fileCopyright?.trim());
  return (
    <div className="grid gap-1" data-batch-export-file-metadata="true">
      <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
        <div className="grid gap-1">
          <label className={labelClassName} htmlFor={`${id}-author`}>{COPY.authorLabel}</label>
          <input
            aria-describedby={`${id}-help`}
            className={fieldClassName}
            id={`${id}-author`}
            maxLength={MAX_BATCH_EXPORT_FILE_AUTHOR_LENGTH}
            onChange={event => onChange('fileAuthor', event.currentTarget.value)}
            placeholder={COPY.placeholder}
            type="text"
            value={values.fileAuthor ?? ''}
          />
        </div>
        <div className="grid gap-1">
          <label className={labelClassName} htmlFor={`${id}-copyright`}>{COPY.copyrightLabel}</label>
          <input
            aria-describedby={`${id}-help`}
            className={fieldClassName}
            id={`${id}-copyright`}
            maxLength={MAX_BATCH_EXPORT_FILE_COPYRIGHT_LENGTH}
            onChange={event => onChange('fileCopyright', event.currentTarget.value)}
            placeholder={COPY.placeholder}
            type="text"
            value={values.fileCopyright ?? ''}
          />
        </div>
      </div>
      <p className={metaClassName} id={`${id}-help`}>{!carries && typed ? COPY.webpNote : COPY.help}</p>
      <p className={metaClassName}>{COPY.altTextNote}</p>
    </div>
  );
}
